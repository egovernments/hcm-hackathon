package org.egov.hcm.report.core.run;

import com.clickhouse.client.api.data_formats.internal.BinaryStreamReader.ArrayValue;
import jakarta.annotation.PreDestroy;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.hcm.report.core.config.Messages;
import org.egov.hcm.report.core.config.TemplateCatalog.Column;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterType;
import org.egov.hcm.report.core.config.TemplateCatalog.RowLimit;
import org.egov.hcm.report.core.config.TemplateCatalog.RowScope;
import org.egov.hcm.report.core.config.TemplateCatalog.ValueOption;
import org.egov.hcm.report.core.export.ExportSettings;
import org.egov.hcm.report.core.export.ExportTemp;
import org.egov.hcm.report.core.export.FileNames;
import org.egov.hcm.report.core.export.PartingWriter;
import org.egov.hcm.report.core.export.PartingWriter.Finished;
import org.egov.hcm.report.core.export.ReportWriter;
import org.egov.hcm.report.core.export.ReportWriter.Options;
import org.egov.hcm.report.core.export.ReportWriters;
import org.egov.hcm.report.core.export.ZipPackager;
import org.egov.hcm.report.core.insight.InsightRefresher;
import org.egov.hcm.report.core.query.OutputColumn;
import org.egov.hcm.report.core.query.Query;
import org.egov.hcm.report.core.query.QueryBuilder;
import org.egov.hcm.report.core.query.QueryBuilder.Slice;
import org.egov.hcm.report.core.query.QueryBuilder.Window;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeService;
import org.egov.hcm.report.core.spec.FilterSetting;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecColumn;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ErrorCatalogue;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.RowFilter;
import org.egov.hcm.report.model.RunStage;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.FileStorePort;
import org.egov.hcm.report.port.LocalizationPort;
import org.egov.hcm.report.port.ScopePort.Campaign;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.Run;
import org.egov.hcm.report.store.RunRepository.StoredFile;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Component
@EnableConfigurationProperties(SummarySettings.class)
public class RunExecutor {

    private static final Logger log = LoggerFactory.getLogger(RunExecutor.class);
    private static final String CREATED = "HCM_REPORT_COLUMN_CREATED_TIME";
    private static final double BYTES_PER_MB = 1024.0 * 1024.0;
    private static final DateTimeFormatter LIST_TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm", Locale.ROOT);

    private record Unit(ResolvedSheet sheet, Slice slice, int number) {
    }

    private static final class Stopped extends RuntimeException {
        Stopped() {
            super(null, null, false, false);
        }
    }

    private final RunRepository runs;
    private final ReportPlanner planner;
    private final ScopeService scopes;
    private final SpecResolver specs;
    private final UserDirectoryPort directory;
    private final QueryBuilder builder;
    private final AnalyticsStorePort store;
    private final ReportWriters writers;
    private final ExportSettings export;
    private final ExportTemp temp;
    private final FileStorePort files;
    private final ConfigPort config;
    private final ObjectProvider<LocalizationPort> localization;
    private final ErrorCatalogue catalogue;
    private final RunSettings settings;
    private final JsonMapper json;
    private final RunNotifier notifier;
    private final SummaryWording wording;
    private final SummarySettings summary;
    private final InsightRefresher insights;
    private final Semaphore slots;
    private final ScheduledExecutorService heartbeats = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().daemon().name("run-heartbeat").factory());

    public RunExecutor(RunRepository runs, ReportPlanner planner, ScopeService scopes, SpecResolver specs,
            UserDirectoryPort directory, QueryBuilder builder, AnalyticsStorePort store, ReportWriters writers,
            ExportSettings export, ExportTemp temp, FileStorePort files, ConfigPort config,
            ObjectProvider<LocalizationPort> localization, ErrorCatalogue catalogue, RunSettings settings, JsonMapper json,
            RunNotifier notifier, SummaryWording wording, SummarySettings summary, InsightRefresher insights) {
        this.insights = insights;
        this.wording = wording;
        this.summary = summary;
        this.notifier = notifier;
        this.runs = runs;
        this.planner = planner;
        this.scopes = scopes;
        this.specs = specs;
        this.directory = directory;
        this.builder = builder;
        this.store = store;
        this.writers = writers;
        this.export = export;
        this.temp = temp;
        this.files = files;
        this.config = config;
        this.localization = localization;
        this.catalogue = catalogue;
        this.settings = settings;
        this.json = json;
        this.slots = new Semaphore(config.limits().runExecutorThreads());
    }

    @PreDestroy
    void close() {
        heartbeats.shutdownNow();
    }

    public Run execute(String tenantId, UUID runId, String workflowRunId) {
        Run run = find(tenantId, runId);
        boolean open = "QUEUED".equals(run.status()) || "RUNNING".equals(run.status());
        if (!open || !slots.tryAcquire()) {
            return run;
        }
        boolean started = false;
        try {
            Optional<UUID> attempt = runs.claim(runId, tenantId, workflowRunId, Instant.now(), settings.lease().toSeconds());
            if (attempt.isPresent()) {
                Thread.ofVirtual().name("run-" + runId).start(() -> {
                    try {
                        work(tenantId, runId, attempt.get());
                    } catch (RuntimeException e) {
                        log.error("run={} left to its lease cause={}", runId, e.getClass().getSimpleName());
                    } finally {
                        slots.release();
                    }
                });
                started = true;
            }
        } finally {
            if (!started) {
                slots.release();
            }
        }
        return find(tenantId, runId);
    }

    private Run find(String tenantId, UUID runId) {
        return runs.findForExecution(runId, tenantId).orElseThrow(() -> new ReportException(ErrorCode.NOT_FOUND, "Not found.",
                "No report run with this id exists.", Map.of("id", runId.toString())));
    }

    private void work(String tenantId, UUID id, UUID attempt) {
        Watch watch = new Watch(id, tenantId, attempt);
        long beat = settings.heartbeat().toMillis();
        Future<?> beating = heartbeats.scheduleWithFixedDelay(watch::beat, beat, beat, TimeUnit.MILLISECONDS);
        try {
            attempt(find(tenantId, id), watch);
        } catch (Stopped e) {
            log.info("run={} stopped cancelled={}", id, runs.markCancelled(id, tenantId, attempt, Instant.now()));
        } catch (RuntimeException e) {
            ErrorCode code = e instanceof ReportException known ? known.code() : ErrorCode.INTERNAL_ERROR;
            String reason = e instanceof ReportException ? e.getMessage() : "Something went wrong.";
            runs.fail(id, tenantId, attempt, code.getValue(), reason, catalogue.get(code).retryable(), Instant.now());
            if (code == ErrorCode.INTERNAL_ERROR) {
                log.error("run={} failed code={}", id, code, e);
            } else {
                log.warn("run={} failed code={}", id, code);
            }
        } finally {
            beating.cancel(false);
        }
        notifier.finished(tenantId, id);
    }

    private void attempt(Run run, Watch watch) {
        double delay = settings.retryDelay().toMillis();
        for (int attempt = 1; ; attempt++, delay *= settings.retryMultiplier()) {
            try {
                generate(run, watch);
                return;
            } catch (ReportException e) {
                // The file store retries its own calls.
                if (attempt >= settings.attempts() || !catalogue.get(e.code()).retryable() || e.code() == ErrorCode.FILESTORE_UNAVAILABLE) {
                    throw e;
                }
                log.warn("run={} attempt={} code={}", run.id(), attempt, e.code());
            }
            try {
                Thread.sleep((long) delay);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new Stopped();
            }
        }
    }

    private void generate(Run run, Watch watch) {
        watch.stage(RunStage.QUERYING);
        List<StoredFile> stored = new ArrayList<>();
        boolean completed = false;
        Path dir = temp.create();
        try {
            ResolvedSpec spec = resolve(run);
            ReportWriter writer = writers.get(run.format());
            Map<String, String> labels = labels(spec);
            FileNames names = names(spec, run, labels);
            RunSummarizer summarizer = new RunSummarizer(run.id(),
                    spec.templateCode() == null ? null : config.template(spec.templateCode()).orElse(null),
                    builder.notAdditive(spec.dataset()), builder.maxSlices());
            List<Finished> parts = write(run, spec, writer, names, dir, labels, summarizer, watch);
            long rows = parts.stream().mapToLong(p -> p.facts().rows()).sum();
            boolean zip = parts.size() > 1 && Boolean.TRUE.equals(planner.output(spec).zipParts());
            if (zip) {
                watch.stage(RunStage.PACKAGING);
                Path target = dir.resolve("report.zip");
                long bytes = ZipPackager.pack(parts.stream().map(p -> new ZipPackager.Entry(p.file(), p.fileName())).toList(),
                        target, writer.compressible());
                watch.stage(RunStage.UPLOADING);
                stored.add(store(run, 1, target, names.zipName(), ZipPackager.CONTENT_TYPE, rows,
                        parts.stream().mapToInt(p -> p.facts().sheets()).sum(), bytes));
            } else {
                watch.stage(RunStage.UPLOADING);
                for (Finished part : parts) {
                    watch.check();
                    stored.add(store(run, part.part(), part.file(), part.fileName(), part.contentType(), part.facts().rows(),
                            part.facts().sheets(), part.facts().bytes()));
                }
            }
            watch.stage(RunStage.SUMMARISING);
            completed = runs.complete(run.id(), run.tenantId(), watch.attempt, stored, rows,
                    summarizer.summary(rows, labels, () -> coverage(spec)).map(summary -> wording.reword(run, summary)).<JsonNode>map(json::valueToTree)
                    .orElse(null), Instant.now());
            log.info("run={} completed={} rows={} files={}", run.id(), completed, rows, stored.size());
            if (completed) {
                refreshInsights(run);
            }
        } finally {
            if (!completed) {
                stored.forEach(file -> quietly(run, () -> files.delete(run.tenantId(), file.storeRef())));
            }
            quietly(run, () -> temp.delete(dir));
        }
    }

    private void refreshInsights(Run run) {
        Thread.startVirtualThread(() -> {
            try {
                insights.refresh(run.tenantId(), run.contextId(), null);
            } catch (RuntimeException e) {
                log.warn("run={} insights not refreshed cause={}", run.id(), e.getClass().getSimpleName());
            }
        });
    }

    private static void quietly(Run run, Runnable cleanup) {
        try {
            cleanup.run();
        } catch (RuntimeException e) {
            log.warn("run={} cleanup failed cause={}", run.id(), e.getClass().getSimpleName());
        }
    }

    private StoredFile store(Run run, int part, Path file, String name, String contentType, long rows, int sheets, long bytes) {
        double mb = BigDecimal.valueOf(bytes / BYTES_PER_MB).setScale(2, RoundingMode.UP).doubleValue();
        return new StoredFile(part, name, contentType, rows, sheets, mb, files.put(run.tenantId(), file, name, contentType));
    }

    private ResolvedSpec resolve(Run run) {
        List<String> roles = directory.roles(run.tenantId(), run.owner().toString());
        if (roles.isEmpty()) {
            throw denied(ErrorCode.SCOPE_DENIED, "The owner of the report has no reporting access.");
        }
        ReportSpec spec = json.treeToValue(run.spec(), ReportSpec.class);
        ResolvedScope scope = scopes.resolve(new Identity(run.owner().toString(), run.tenantId(), roles), run.contextId(),
                spec.getBoundaryCodes(), ObjectTypeEnum.REPORT_RUN, run.id().toString());
        // The run is listed to everyone with its stored scope key, so its files may not come from another scope.
        if (!run.scopeKey().equals(scope.scopeKey())) {
            throw denied(ErrorCode.OUT_OF_SCOPE, "The access of the owner changed after the report was requested.");
        }
        return specs.resolve(spec, scope);
    }

    private static ReportException denied(ErrorCode code, String message) {
        return new ReportException(code, message, "Create the report again.", Map.of());
    }

    static String campaign(ResolvedScope scope) {
        String name = scope.campaign() == null ? null : scope.campaign().name();
        return name == null || name.codePoints().noneMatch(Character::isLetterOrDigit) ? scope.contextId() : name;
    }

    private String titleCode(ResolvedSpec spec) {
        return spec.templateCode() == null ? spec.dataset().labelCode() : config.template(spec.templateCode()).orElseThrow().titleCode();
    }

    private static boolean named(Map<String, String> labels, String code) {
        return !label(labels, code).equals(code);
    }

    private FileNames names(ResolvedSpec spec, Run run, Map<String, String> labels) {
        Map<String, String> values = new HashMap<>();
        values.put("templateCode", spec.templateCode() == null ? spec.datasetKey() : spec.templateCode());
        values.put("report", label(labels, titleCode(spec)));
        values.put("campaign", campaign(spec.scope()));
        values.put("date", run.createdAt().atZone(spec.timezone()).toLocalDate().toString());
        values.put("boundary", spec.scope().codes().stream().filter(code -> named(labels, code)).map(labels::get)
                .collect(Collectors.joining("_")));
        spec.filters().values().stream().filter(f -> f.type() == FilterType.DATE_RANGE).findFirst().ifPresent(f -> {
            values.put("dateFrom", f.from() == null ? null : f.from().toString());
            values.put("dateTo", f.to() == null ? null : f.to().toString());
        });
        boolean ownFiles = planner.limit(spec).per() == RowScope.FILE || writers.get(run.format()).maxSheets() == 1;
        boolean several = spec.sheets().size() > 1 || spec.sheets().getFirst().splitBy() != null;
        return FileNames.of(planner.output(spec).fileNamePattern(), values, ownFiles && several);
    }

    private List<Finished> write(Run run, ResolvedSpec spec, ReportWriter writer, FileNames names, Path dir,
            Map<String, String> labels, RunSummarizer summarizer, Watch watch) {
        List<Finished> parts = new ArrayList<>();
        RowLimit limit = planner.limit(spec);
        PartingWriter out = new PartingWriter(writer, Options.of(spec.timezone(), config.settings().excel()), limit,
                export.maxSheetsPerWorkbook(), names, dir, parts::add);
        try {
            for (Unit unit : units(spec)) {
                sheet(run, spec, unit, out, Math.min(limit.rows(), writer.maxRowsPerSheet()), labels, summarizer, watch);
            }
            out.close();
            return parts;
        } catch (RuntimeException e) {
            out.abort();
            throw e;
        }
    }

    private List<Unit> units(ResolvedSpec spec) {
        List<Unit> units = new ArrayList<>();
        for (ResolvedSheet sheet : spec.sheets()) {
            int number = 0;
            for (Slice slice : planner.slices(spec, sheet)) {
                units.add(new Unit(sheet, slice, ++number));
            }
        }
        return units;
    }

    private void sheet(Run run, ResolvedSpec spec, Unit unit, PartingWriter out, long window,
            Map<String, String> labels, RunSummarizer summarizer, Watch watch) {
        ResolvedSheet sheet = unit.sheet();
        List<OutputColumn> columns = builder.rows(spec, sheet, unit.slice(), null).columns();
        List<OutputColumn> shown = columns.stream().filter(c -> !c.hidden()).toList();
        Masking masking = new Masking(spec.scope(), sheet, columns);
        summarizer.sheet(sheet, columns);
        String mask = config.settings().personalData().mask();
        out.beginSheet(header(spec, unit, shown, labels, notes(run, spec, sheet, labels)));
        for (long offset = 0; ; offset += window) {
            watch.check();
            Query query = builder.rows(spec, sheet, unit.slice(), new Window(offset, window));
            long read = store.stream(spec.scope(), query.sql(), query.params(), row -> {
                watch.writing();
                Object[] cells = new Object[shown.size()];
                for (int i = 0; i < cells.length; i++) {
                    OutputColumn column = shown.get(i);
                    cells[i] = masking.hides(column, row) ? mask : cell(column, row.get(column.alias()), labels, spec.timezone());
                }
                out.row(cells);
                summarizer.row(row);
                return true;
            });
            if (read < window) {
                break;
            }
        }
        out.endSheet();
    }

    static String listed(List<?> items, ZoneId zone) {
        return items.stream().map(item -> item instanceof ZonedDateTime time
                ? LIST_TIME.format(time.withZoneSameInstant(zone)) : String.valueOf(item)).collect(Collectors.joining(", "));
    }

    private Object cell(OutputColumn column, Object value, Map<String, String> labels, ZoneId zone) {
        if (value instanceof ArrayValue list) {
            return listed(list.asList().stream().map(item -> worded(config, column.code(), item, labels)).toList(), zone);
        }
        return SpecResolver.BOUNDARY.equals(column.code()) && value != null ? label(labels, value.toString())
                : worded(config, column.code(), value, labels);
    }

    static List<ValueOption> columnOptions(ConfigPort config, String column) {
        return config.column(column).map(Column::valueSet).flatMap(config::valueSet).orElse(List.of());
    }

    /** A listed value of the column in words; any other value, such as a code the configuration does not know, stays as it is. */
    static Object worded(ConfigPort config, String column, Object value, Map<String, String> labels) {
        List<ValueOption> options = columnOptions(config, column);
        // Some of these columns are stored as a flag or a count; of two options the first one means true.
        String flag = options.size() == 2 ? String.valueOf(value) : "";
        Object listed = flag.matches(QueryBuilder.TRUE_FLAG) ? options.getFirst().value() : flag.matches(QueryBuilder.FALSE_FLAG) ? options.getLast().value() : value;
        return options.stream().filter(option -> option.value().equals(listed)).findFirst()
                .<Object>map(option -> label(labels, option.labelCode())).orElse(value);
    }

    private List<String> notes(Run run, ResolvedSpec spec, ResolvedSheet sheet, Map<String, String> labels) {
        List<String> notes = new ArrayList<>();
        notes.add(filterLabel(SpecResolver.CAMPAIGN, labels) + ": " + campaign(spec.scope()));
        notes.add(filterLabel(SpecResolver.BOUNDARY, labels) + ": "
                + spec.scope().codes().stream().map(code -> label(labels, code)).collect(Collectors.joining(", ")));
        sheet.filters().values().forEach(f -> notes.add(filterLabel(f.key(), labels) + ": " + filterValue(spec, f, labels)));
        RowFilter kept = sheet.rowFilter();
        if (kept != null) {
            String op = switch (kept.getOp()) {
                case LT -> "<";
                case LE -> "≤";
                case GT -> ">";
                case GE -> "≥";
            };
            notes.add(label(labels, sheet.column(kept.getColumn()).orElseThrow().definition().labelCode()) + " " + op + " "
                    + kept.getValue().toPlainString());
        }
        notes.add(label(labels, CREATED) + ": " + LIST_TIME.format(run.createdAt().atZone(spec.timezone()))
                + " (" + spec.timezone().getId() + ")");
        return notes;
    }

    /**
     * The period and areas the summary names: the run's date range (from the request, the template or the campaign
     * days), or the whole campaign when there is none or it spans exactly the campaign; and the scope's areas.
     */
    private RunSummarizer.Coverage coverage(ResolvedSpec spec) {
        FilterSetting range = Stream.concat(spec.filters().values().stream(),
                        spec.sheets().stream().flatMap(sheet -> sheet.filters().values().stream()))
                .filter(f -> f.type() == FilterType.DATE_RANGE && (f.from() != null || f.to() != null))
                .findFirst().orElse(null);
        Campaign campaign = spec.scope().campaign();
        LocalDate start = campaign == null ? null : campaign.startDate();
        LocalDate end = campaign == null ? null : campaign.endDate();
        boolean whole = range == null || start != null && end != null && start.equals(range.from()) && end.equals(range.to());
        return new RunSummarizer.Coverage(range == null ? start : range.from(), range == null ? end : range.to(), whole,
                spec.scope().codes(), summary.maxAreas());
    }

    private String filterLabel(String key, Map<String, String> labels) {
        return label(labels, config.filter(key).orElseThrow().labelCode());
    }

    private String filterValue(ResolvedSpec spec, FilterSetting filter, Map<String, String> labels) {
        if (filter.type() == FilterType.DATE_RANGE) {
            return Objects.toString(filter.from(), "") + " – " + Objects.toString(filter.to(), "");
        }
        if (filter.type() == FilterType.USER && !Boolean.TRUE.equals(spec.scope().role().personalData())) {
            return config.settings().personalData().mask();
        }
        return filter.values().stream().map(value -> filter.type() == FilterType.BOUNDARY_LEVEL ? areaHeading(labels, value.toString())
                : options(filter.key()).stream().filter(option -> option.value().equals(value)).findFirst()
                        .map(option -> label(labels, option.labelCode())).orElse(value.toString())).collect(Collectors.joining(", "));
    }

    private List<ValueOption> options(String filter) {
        return Optional.ofNullable(config.filter(filter).orElseThrow().valueSet()).flatMap(config::valueSet).orElse(List.of());
    }

    private ReportWriter.Sheet header(ResolvedSpec spec, Unit unit, List<OutputColumn> shown, Map<String, String> labels,
            List<String> notes) {
        List<ReportWriter.Column> columns = shown.stream().map(c -> {
            boolean area = SpecResolver.BOUNDARY.equals(c.code());
            String label = area ? areaHeading(labels, c.labelCode()) : label(labels, c.labelCode());
            boolean numbered = c.repeatValue() != null && !area;
            return new ReportWriter.Column(c.code(), numbered ? label + " " + c.repeatValue() : label,
                    PreviewService.type(c.type()), c.format());
        }).toList();
        ResolvedSheet sheet = unit.sheet();
        String title = label(labels, sheet.nameCode());
        String key = title == null ? sheet.key() : title;
        String value = unit.slice().splitValue();
        if (value == null) {
            return new ReportWriter.Sheet(key, title, columns, notes);
        }
        boolean hidden = !Boolean.TRUE.equals(spec.scope().role().personalData())
                && sheet.column(sheet.splitBy()).map(SpecColumn::personal).orElse(true);
        String name = hidden ? String.valueOf(unit.number()) : label(labels, worded(config, sheet.splitBy(), value, labels).toString());
        boolean unnamed = SpecResolver.BOUNDARY.equals(sheet.splitBy()) && !named(labels, value);
        return new ReportWriter.Sheet(key + "_" + (unnamed ? unit.number() : name), name, columns, notes);
    }

    /** A report's own message code with no wording reads as words; any other code, such as an area's, stays as it is. */
    static String label(Map<String, String> labels, String code) {
        String label = code == null ? null : labels.get(code);
        if (label != null && !label.isBlank() && !label.equals(code)) {
            return label;
        }
        return code == null || !code.startsWith("HCM_REPORT_") ? code : words(code);
    }

    /** An area column is headed by its area type, which reads as words when there is no wording for it. */
    static String areaHeading(Map<String, String> labels, String type) {
        String label = label(labels, type);
        return label.equals(type) ? words(type) : label;
    }

    private static String words(String code) {
        String words = code.replaceFirst("^HCM_REPORT_(COLUMN_|SHEET_|TAG_|FILTER_|VALUE_)?", "").replaceFirst("_(TITLE|DESCRIPTION)$", "")
                .replace('_', ' ').toLowerCase(Locale.ROOT);
        return words.isEmpty() ? code : Character.toUpperCase(words.charAt(0)) + words.substring(1);
    }

    private Map<String, String> labels(ResolvedSpec spec) {
        LocalizationPort port = localization.getIfAvailable();
        if (port == null) {
            return Messages.of(spec.locale());
        }
        Set<String> codes = new LinkedHashSet<>(config.boundaryTypes());
        codes.addAll(Messages.codes(RunSummarizer.PREFIX));
        codes.addAll(spec.scope().codes());
        codes.add(CREATED);
        codes.add(titleCode(spec));
        for (String key : List.of(SpecResolver.CAMPAIGN, SpecResolver.BOUNDARY)) {
            codes.add(config.filter(key).orElseThrow().labelCode());
        }
        for (ResolvedSheet sheet : spec.sheets()) {
            if (sheet.nameCode() != null) {
                codes.add(sheet.nameCode());
            }
            sheet.columns().forEach(column -> {
                codes.add(column.definition().labelCode());
                columnOptions(config, column.key()).forEach(option -> codes.add(option.labelCode()));
            });
            sheet.filters().keySet().forEach(key -> {
                codes.add(config.filter(key).orElseThrow().labelCode());
                options(key).forEach(option -> codes.add(option.labelCode()));
            });
            if (sheet.column(SpecResolver.BOUNDARY).isPresent()) {
                // Read before the rows: a label query inside an open row stream could wait for a store slot the stream itself holds.
                Query query = builder.boundaries(spec, sheet);
                store.stream(spec.scope(), query.sql(), query.params(), row -> row.get("v") == null || codes.add(row.get("v").toString()) || true);
            }
        }
        try {
            return port.labels(spec.scope().tenantId(), spec.locale(), codes);
        } catch (ReportException e) {
            log.warn("labels unavailable, the service's own wording is used code={}", e.code());
            return Messages.of(spec.locale());
        }
    }

    private final class Watch {

        private final UUID id;
        private final String tenantId;
        private final UUID attempt;
        private volatile boolean stopped;
        private boolean writing;

        Watch(UUID id, String tenantId, UUID attempt) {
            this.id = id;
            this.tenantId = tenantId;
            this.attempt = attempt;
        }

        void beat() {
            try {
                if (!runs.heartbeat(id, tenantId, attempt) || runs.findForExecution(id, tenantId).map(Run::cancelRequested).orElse(true)) {
                    stopped = true;
                }
            } catch (RuntimeException e) {
                log.warn("run={} heartbeat failed cause={}", id, e.getClass().getSimpleName());
            }
        }

        void check() {
            if (stopped) {
                throw new Stopped();
            }
        }

        void stage(RunStage stage) {
            writing = stage == RunStage.WRITING;
            runs.setStage(id, tenantId, attempt, stage.getValue());
            beat();
            check();
        }

        void writing() {
            if (!writing) {
                stage(RunStage.WRITING);
            }
            check();
        }
    }
}
