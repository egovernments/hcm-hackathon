package org.egov.hcm.report.core.run;

import org.egov.hcm.report.core.query.QueryBuilder;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.UnaryOperator;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.hcm.report.core.config.Messages;
import org.egov.hcm.report.core.config.TemplateCatalog;
import org.egov.hcm.report.core.config.TemplateCatalog.Column;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterRef;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterType;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.ValueOption;
import org.egov.hcm.report.core.query.OutputColumn;
import org.egov.hcm.report.core.run.ReportPlanner.Plan;
import org.egov.hcm.report.core.run.ReportPlanner.SheetPlan;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.spec.FilterSetting;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecColumn;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ColumnInfo;
import org.egov.hcm.report.model.ColumnType;
import org.egov.hcm.report.model.Estimate;
import org.egov.hcm.report.model.FilterValue;
import org.egov.hcm.report.model.LargeReportAdvisory;
import org.egov.hcm.report.model.PreviewResult;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.RunnableSpec;
import org.egov.hcm.report.model.SheetSpec;
import org.egov.hcm.report.model.SpecPatch;
import org.egov.hcm.report.model.Suggestion;
import org.egov.hcm.report.model.SuggestionKind;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.LocalizationPort;
import org.egov.hcm.report.store.ChatRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class PreviewService {

    private static final Logger log = LoggerFactory.getLogger(PreviewService.class);
    private static final int CONTRACT_MAX_SAMPLE_ROWS = 20;

    private final ReportPlanner planner;
    private final ConfigPort config;

    private final QueryBuilder queries;
    private final LocalizationPort localization;
    private final ReportQuestions questions;
    private final ChatRepository chats;

    public PreviewService(ReportPlanner planner, ConfigPort config, QueryBuilder queries, LocalizationPort localization,
            ReportQuestions questions, ChatRepository chats) {
        this.questions = questions;
        this.chats = chats;
        this.localization = localization;
        this.queries = queries;
        this.planner = planner;
        this.config = config;
    }

    public PreviewResult preview(Identity identity, RunnableSpec request, String sheetKey) {
        return shown(planner.plan(identity, request), sheetKey);
    }

    /** A preview with what the user could still choose, without the questions in {@code asked}. */
    public PreviewResult preview(Identity identity, RunnableSpec request, String sheetKey, Set<String> asked) {
        Plan plan = planner.plan(identity, request);
        return shown(plan, sheetKey).questions(plan.rows() == 0 ? List.of() : questions.next(plan.spec(), asked, turn(identity)));
    }

    // Every new chat turns the questions on, so two chats in a row do not start alike.
    private int turn(Identity identity) {
        try {
            return chats.opened(identity.tenantId(), UUID.fromString(identity.uuid()));
        } catch (RuntimeException e) {
            log.warn("questions keep their usual order cause={}", e.getClass().getSimpleName());
            return 0;
        }
    }

    private PreviewResult shown(Plan plan, String sheetKey) {
        SheetPlan shown = sheetKey == null ? plan.sheets().getFirst() : plan.sheets().stream()
                .filter(s -> s.sheet().key().equals(sheetKey)).findFirst()
                .orElseThrow(() -> ReportException.invalidSpec("The report has no such sheet.", Map.of("field", "sheetKey")));
        List<OutputColumn> columns = shown.columns().stream().filter(c -> !c.hidden()).toList();
        Masking masking = new Masking(plan.spec().scope(), shown.sheet(), shown.columns());
        Map<String, String> labels = labels(plan.spec(), columns);
        List<ColumnInfo> infos = columns.stream().map(c -> new ColumnInfo(c.code(),
                config.column(c.code()).orElseThrow().labelCode(), type(c.type()), masking.mayHide(c))
                .label(SpecResolver.BOUNDARY.equals(c.code()) ? RunExecutor.areaHeading(labels, c.labelCode()) : RunExecutor.label(labels, c.labelCode()))
                .repeatValue(c.repeatValue())).toList();
        List<List<Object>> samples = new ArrayList<>();
        for (int row = 0; row < Math.min(config.limits().previewSampleRows(), CONTRACT_MAX_SAMPLE_ROWS); row++) {
            List<Object> cells = new ArrayList<>();
            for (int i = 0; i < columns.size(); i++) {
                cells.add(masking.mayHide(columns.get(i)) ? config.settings().personalData().mask()
                        : RunExecutor.worded(config, columns.get(i).code(), sample(columns.get(i), row, i), labels));
            }
            samples.add(cells);
        }
        return new PreviewResult(plan.spec().toSpec(), shown.sheet().key(), infos, samples, PreviewResult.SyntheticEnum.TRUE,
                new Estimate(count(plan.rows()), true), plan.files())
                .explainCode(plan.spec().explainCode())
                .query(queries.rows(plan.spec(), shown.sheet(), null).sql())
                .advisory(plan.large() || plan.overFormatLimit() ? advisory(plan, shown) : null);
    }

    private Map<String, String> labels(ResolvedSpec spec, List<OutputColumn> columns) {
        try {
            return localization.labels(spec.scope().tenantId(), spec.locale(), columns.stream().flatMap(c -> Stream.concat(Stream.of(c.labelCode()),
                    RunExecutor.columnOptions(config, c.code()).stream().map(ValueOption::labelCode))).distinct().toList());
        } catch (ReportException e) {
            return Messages.of(spec.locale());
        }
    }

    static int count(long rows) {
        return (int) Math.min(rows, Integer.MAX_VALUE);
    }

    static ColumnType type(TemplateCatalog.ColumnType type) {
        return type == TemplateCatalog.ColumnType.LIST ? ColumnType.STRING : ColumnType.fromValue(type.name().toLowerCase());
    }

    private Object sample(OutputColumn column, int row, int index) {
        Column definition = config.column(column.code()).orElseThrow();
        if (SpecResolver.BOUNDARY.equals(column.code())) {
            return "BND_" + column.repeatValue() + "_" + (index == 0 ? 1 : row + 1);
        }
        LocalDate day = LocalDate.of(2026, 1, 1).plusDays(row);
        return switch (column.type()) {
            case INTEGER -> (row + 1) * (index + 1);
            case DECIMAL, PERCENT -> 60 + row * 7.5;
            case BOOLEAN -> row % 2 == 0;
            case DATE -> day.toString();
            case DATETIME -> day.atTime(10, 0) + ":00Z";
            default -> Optional.ofNullable(definition.valueSet()).flatMap(config::valueSet).filter(set -> !set.isEmpty())
                    .<Object>map(set -> set.get(row % set.size()).value())
                    .orElse("SAMPLE_" + column.code().toUpperCase() + "_" + (row + 1));
        };
    }

    private LargeReportAdvisory advisory(Plan plan, SheetPlan shown) {
        ResolvedSpec spec = plan.spec();
        List<Suggestion> found = new ArrayList<>();
        if (plan.overFormatLimit()) {
            planner.output(spec).formats().stream().filter(f -> !f.equals(ReportFormat.PDF.getValue())).findFirst()
                    .ifPresent(format -> suggest(found, SuggestionKind.SWITCH_FORMAT,
                            new SpecPatch().format(ReportFormat.fromValue(format))).estimatedRows(count(shown.rows())));
        }
        spec.filters().values().stream().filter(f -> f.type() == FilterType.DATE_RANGE && f.from() != null && f.to() != null
                && f.from().isBefore(f.to())).findFirst().ifPresent(f -> suggest(found, SuggestionKind.NARROW_DATES,
                        new SpecPatch().filters(Map.of(f.key(), new FilterValue().from(laterHalf(f)).to(f.to())))));
        ResolvedSheet sheet = shown.sheet();
        int root = spec.scope().level();
        if (sheet.layout() != Layout.LIST && sheet.boundaryLevel() > root) {
            levelFilter(spec).ifPresent(key -> suggest(found, SuggestionKind.AGGREGATE_UP, new SpecPatch().filters(Map.of(key,
                    new FilterValue().values(List.of(config.boundaryTypes().get(sheet.boundaryLevel() - 2)))))));
        }
        boolean chosenLevel = sheet.filters().values().stream().anyMatch(f -> f.type() == FilterType.BOUNDARY_LEVEL);
        if (sheet.splitBy() == null && sheet.column(SpecResolver.BOUNDARY).isPresent() && sheet.boundaryLevel() > root
                && (!chosenLevel || sheet.boundaryLevel() == root + 1)) {
            suggest(found, SuggestionKind.SPLIT_BY_BOUNDARY, sheets(spec, sheet, s -> s.splitBy(SpecResolver.BOUNDARY)));
        }
        Masking masking = new Masking(spec.scope(), sheet, shown.columns());
        LinkedHashSet<String> hidden = shown.columns().stream().filter(masking::mayHide).map(OutputColumn::code)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        LinkedHashSet<String> kept = sheet.columns().stream().map(SpecColumn::key).filter(key -> !hidden.contains(key))
                .collect(Collectors.toCollection(LinkedHashSet::new));
        if (!hidden.isEmpty() && !kept.isEmpty() && kept.size() < sheet.columns().size()) {
            BigDecimal size = plan.files().getApproxSizeMb().multiply(BigDecimal.valueOf(kept.size()))
                    .divide(BigDecimal.valueOf(sheet.columns().size()), 2, RoundingMode.UP);
            suggest(found, SuggestionKind.DROP_COLUMNS, sheets(spec, sheet, s -> s.columns(kept)
                    .sort(s.getSort() == null ? null : s.getSort().stream().filter(k -> kept.contains(k.getKey())).toList())
                    .splitBy(kept.contains(s.getSplitBy()) ? s.getSplitBy() : null)))
                    .estimatedRows(count(shown.rows())).approxSizeMb(size);
        }
        return new LargeReportAdvisory(LargeReportAdvisory.CodeEnum.LARGE_REPORT, count(plan.warnRows()), count(plan.rows()),
                spec.format() != ReportFormat.PDF, found);
    }

    private static LocalDate laterHalf(FilterSetting range) {
        return range.from().plusDays((ChronoUnit.DAYS.between(range.from(), range.to()) + 1) / 2);
    }

    private Optional<String> levelFilter(ResolvedSpec spec) {
        return Optional.ofNullable(spec.templateCode()).flatMap(config::template).stream().flatMap(t -> t.filters().stream())
                .map(FilterRef::key).filter(key -> config.filter(key).orElseThrow().type() == FilterType.BOUNDARY_LEVEL).findFirst();
    }

    private static SpecPatch sheets(ResolvedSpec spec, ResolvedSheet changed, UnaryOperator<SheetSpec> change) {
        return new SpecPatch().sheets(spec.toSpec().getSheets().stream()
                .map(s -> s.getKey().equals(changed.key()) ? change.apply(s) : s).toList());
    }

    private static Suggestion suggest(List<Suggestion> found, SuggestionKind kind, SpecPatch patch) {
        Suggestion suggestion = new Suggestion(found.size() + 1, kind, "HCM_REPORT_SUGGESTION_" + kind.getValue(), patch);
        found.add(suggestion);
        return suggestion;
    }
}
