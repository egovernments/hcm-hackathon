package org.egov.hcm.report.core.run;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Supplier;
import java.util.function.UnaryOperator;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.hcm.report.core.config.Messages;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnType;
import org.egov.hcm.report.core.config.TemplateCatalog.Filter;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterRef;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterType;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.MeasureOp;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.config.TemplateCatalog.ValueOption;
import org.egov.hcm.report.core.query.QueryBuilder;
import org.egov.hcm.report.core.query.ReportQueries;
import org.egov.hcm.report.core.spec.FilterSetting;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecColumn;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.FilterValue;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.ReportQuestion;
import org.egov.hcm.report.model.ReportQuestion.InputEnum;
import org.egov.hcm.report.model.ReportQuestion.KindEnum;
import org.egov.hcm.report.model.ReportQuestionOption;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.RowFilter;
import org.egov.hcm.report.model.SheetSpec;
import org.egov.hcm.report.model.SpecPatch;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.LocalizationPort;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;

/** What the user could still choose for a report, worked out from its template, the caller's scope and what the spec already says. */
@Component
@EnableConfigurationProperties(QuestionSettings.class)
public class ReportQuestions {

    static final String SUMMARY = "summary";
    static final String ROWS_BELOW = "rows_below";
    static final String FEWER_GROUPS = "fewer_groups";
    private static final Logger log = LoggerFactory.getLogger(ReportQuestions.class);
    private static final String ASK = "HCM_CHAT_ASK_";
    private static final int MAX_OPTION = 80;
    private static final Map<String, String> SUMMARY_DATASETS = Map.of("beneficiary_delivery", "coverage",
            "household", "household_coverage", "stock_movements", "stock_holder_totals");

    private record Candidate(String key, Supplier<Optional<ReportQuestion>> question) {
    }

    private final SpecResolver specs;
    private final ConfigPort config;
    private final QueryBuilder builder;
    private final ReportQueries queries;
    private final LocalizationPort localization;
    private final QuestionSettings settings;

    public ReportQuestions(SpecResolver specs, ConfigPort config, QueryBuilder builder, ReportQueries queries, LocalizationPort localization,
            QuestionSettings settings) {
        this.specs = specs;
        this.config = config;
        this.builder = builder;
        this.queries = queries;
        this.localization = localization;
        this.settings = settings;
    }

    /** The most useful questions first; {@code turn} decides the order and the wording of equally useful ones. */
    public List<ReportQuestion> next(ResolvedSpec spec, Set<String> asked, int turn) {
        Template template = spec.templateCode() == null ? null : config.template(spec.templateCode()).orElse(null);
        if (template == null) {
            return List.of();
        }
        List<Candidate> narrowing = new ArrayList<>();
        List<Candidate> details = new ArrayList<>(List.of(new Candidate(ROWS_BELOW, () -> rowsBelow(spec, turn)),
                new Candidate(FEWER_GROUPS, () -> fewerGroups(spec, turn))));
        for (FilterRef ref : template.filters()) {
            Filter filter = config.filter(ref.key()).orElseThrow();
            FilterSetting said = spec.filters().get(ref.key());
            if (said != null && said.explicit() || Boolean.TRUE.equals(ref.mustCoverAll()) || !Messages.has(ask(ref.key()))) {
                continue;
            }
            boolean first = filter.type() == FilterType.DATE_RANGE || filter.type() == FilterType.BOUNDARY_LEVEL || filter.type() == FilterType.CYCLE;
            (first ? narrowing : details).add(new Candidate(ref.key(), () -> filter(spec, ref, filter, turn)));
        }
        Collections.rotate(narrowing, -turn);
        Collections.rotate(details, -turn);
        return Stream.of(List.of(new Candidate(SUMMARY, () -> summary(spec, turn))), narrowing, details).flatMap(List::stream)
                .filter(candidate -> !asked.contains(candidate.key())).map(this::made).flatMap(Optional::stream).limit(settings.max()).toList();
    }

    private Optional<ReportQuestion> made(Candidate candidate) {
        try {
            return candidate.question().get();
        } catch (RuntimeException e) {
            log.warn("no question {} cause={}", candidate.key(), e.getClass().getSimpleName());
            return Optional.empty();
        }
    }

    private Optional<ReportQuestion> filter(ResolvedSpec spec, FilterRef ref, Filter filter, int turn) {
        String key = ref.key();
        return switch (filter.type()) {
            case DATE_RANGE -> works(spec, filtered(key, new FilterValue().from(LocalDate.EPOCH).to(LocalDate.EPOCH)))
                    ? Optional.of(question(spec, key, KindEnum.FILTER, turn, Map.of()).input(InputEnum.DATE_RANGE)) : Optional.empty();
            case BOUNDARY_LEVEL -> levels(spec, key, turn);
            case CYCLE -> found(spec, key, cycleColumn(spec), turn);
            case INTEGER -> hours(spec, ref, filter, turn);
            case ENUM -> filter.valueSet() == null ? found(spec, key, boundColumn(spec, key), turn)
                    : options(spec, key, KindEnum.FILTER, turn, listed(config.valueSet(filter.valueSet()).orElse(List.of())));
            default -> Optional.empty();
        };
    }

    // A sheet split by area makes one file part per area, so a deeper level could ask for more parts than allowed.
    private Optional<ReportQuestion> levels(ResolvedSpec spec, String key, int turn) {
        if (spec.sheets().stream().anyMatch(sheet -> SpecResolver.BOUNDARY.equals(sheet.splitBy()))) {
            return Optional.empty();
        }
        int shown = spec.sheets().getFirst().boundaryLevel();
        List<String> types = config.boundaryTypes();
        Map<Object, String> values = new LinkedHashMap<>();
        types.stream().skip(spec.scope().level()).filter(type -> !type.equals(types.get(shown - 1))).forEach(type -> values.put(type, type));
        Map<String, String> labels = labels(spec, values.values());
        values.replaceAll((type, code) -> RunExecutor.areaHeading(labels, code));
        return choices(spec, key, KindEnum.GROUP, turn, values);
    }

    private Optional<ReportQuestion> hours(ResolvedSpec spec, FilterRef ref, Filter filter, int turn) {
        Object preset = ref.defaultValue() != null ? ref.defaultValue() : filter.defaultValue();
        if (!(preset instanceof Number number)) {
            return Optional.empty();
        }
        Map<Object, String> values = new LinkedHashMap<>();
        Stream.of(2L, 3L).map(times -> times * number.longValue()).forEach(count -> values.put(count,
                Messages.text(spec.locale(), "HCM_CHAT_OPTION_HOURS", Map.of("count", count.toString()))));
        return choices(spec, ref.key(), KindEnum.FILTER, turn, values);
    }

    private static Map<Object, String> listed(List<ValueOption> options) {
        return options.stream().collect(Collectors.toMap(ValueOption::value, ValueOption::labelCode, (a, b) -> a, LinkedHashMap::new));
    }

    private Optional<ReportQuestion> options(ResolvedSpec spec, String key, KindEnum kind, int turn, Map<Object, String> codes) {
        Map<String, String> labels = labels(spec, codes.values());
        codes.replaceAll((value, code) -> RunExecutor.label(labels, code));
        return codes.size() < 2 ? Optional.empty() : choices(spec, key, kind, turn, codes);
    }

    /** The values the caller's own rows have; none when there is nothing to choose or too much to list. */
    private Optional<ReportQuestion> found(ResolvedSpec spec, String key, Optional<SpecColumn> column, int turn) {
        if (column.isEmpty() || column.get().personal()) {
            return Optional.empty();
        }
        boolean cycle = config.filter(key).orElseThrow().type() == FilterType.CYCLE;
        List<Object> values = queries.distinct(spec, spec.sheets().getFirst(), column.get());
        if (values.size() < 2 || values.size() > settings.maxOptions()) {
            return Optional.empty();
        }
        Map<String, String> labels = labels(spec, values.stream().map(Object::toString).toList());
        Map<Object, String> texts = new LinkedHashMap<>();
        for (Object value : values) {
            texts.put(cycle ? (Object) Long.valueOf(value.toString()) : value, cycle
                    ? Messages.text(spec.locale(), "HCM_CHAT_OPTION_CYCLE", Map.of("cycle", value.toString()))
                    : RunExecutor.label(labels, value.toString()));
        }
        return choices(spec, key, KindEnum.FILTER, turn, texts);
    }

    private Optional<SpecColumn> cycleColumn(ResolvedSpec spec) {
        String field = spec.dataset().cycleField();
        return spec.dataset().columns().entrySet().stream()
                .filter(e -> field != null && e.getValue() != null && field.equals(e.getValue().field()) && config.column(e.getKey()).isPresent())
                .map(Map.Entry::getKey).findFirst().map(key -> column(spec, key));
    }

    private Optional<SpecColumn> boundColumn(ResolvedSpec spec, String key) {
        return patched(spec, filtered(key, new FilterValue().values(List.of("X"))))
                .map(resolved -> resolved.sheets().getFirst().filters().get(key)).map(FilterSetting::column).map(code -> column(spec, code));
    }

    private SpecColumn column(ResolvedSpec spec, String key) {
        return new SpecColumn(key, config.column(key).orElseThrow(), spec.dataset().columns().get(key), null, null);
    }

    private Optional<ReportQuestion> choices(ResolvedSpec spec, String key, KindEnum kind, int turn, Map<Object, String> texts) {
        List<ReportQuestionOption> options = new ArrayList<>();
        texts.forEach((value, text) -> {
            SpecPatch patch = filtered(key, new FilterValue().values(List.of(value)));
            if (works(spec, patch)) {
                options.add(option(value.toString(), text).specPatch(patch));
            }
        });
        return options.isEmpty() ? Optional.empty() : Optional.of(question(spec, key, kind, turn, Map.of()).options(options));
    }

    private Optional<ReportQuestion> rowsBelow(ResolvedSpec spec, int turn) {
        Map<String, String> limit = Map.of("limit", String.valueOf(settings.behindPercent()));
        for (ResolvedSheet sheet : spec.sheets()) {
            boolean rowsAreAreas = sheet.layout() == Layout.AGGREGATE && sheet.column(SpecResolver.BOUNDARY).isPresent()
                    && sheet.groupBy().stream().allMatch(key -> sameKind(spec, key));
            Optional<SpecColumn> ratio = sheet.columns().stream().filter(c -> c.measure() != null && c.measure().op() == MeasureOp.RATIO
                    && c.definition().type() == ColumnType.PERCENT).findFirst();
            if (!rowsAreAreas || sheet.rowFilter() != null || ratio.isEmpty()) {
                continue;
            }
            SpecPatch patch = changed(spec, sheet, s -> s.rowFilter(new RowFilter(ratio.get().key(), RowFilter.OpEnum.LT,
                    BigDecimal.valueOf(settings.behindPercent()))));
            if (works(spec, patch)) {
                return Optional.of(question(spec, ROWS_BELOW, KindEnum.ROW_FILTER, turn, limit).options(List.of(
                        option("below", Messages.text(spec.locale(), "HCM_CHAT_OPTION_BELOW", limit)).specPatch(patch))));
            }
        }
        return Optional.empty();
    }

    private boolean sameKind(ResolvedSpec spec, String key) {
        return SpecResolver.BOUNDARY.equals(key) || cycleColumn(spec).filter(c -> c.key().equals(key)).isPresent();
    }

    /**
     * One total per area. Cycles keep their own targets and products are not added to each other, so both stay as groups.
     * Holders of one area pass stock to each other: only the balance stays right without them, not what was received or issued.
     */
    private Optional<ReportQuestion> fewerGroups(ResolvedSpec spec, int turn) {
        ResolvedSheet sheet = spec.sheets().getFirst();
        Set<String> products = sheet.groupBy().stream().filter(key -> "campaign_products".equals(config.column(key).orElseThrow().valuesFrom()))
                .collect(Collectors.toSet());
        Set<String> kept = sheet.groupBy().stream().filter(key -> sameKind(spec, key) || products.contains(key)).collect(Collectors.toSet());
        if (spec.sheets().size() > 1 || !kept.contains(SpecResolver.BOUNDARY) || kept.size() == sheet.groupBy().size() || sheet.rowFilter() != null) {
            return Optional.empty();
        }
        List<SpecColumn> figures = sheet.columns().stream().filter(c -> SpecResolver.NUMBERS.contains(c.definition().type())
                && !sheet.groupBy().contains(c.key())).toList();
        Set<String> notAdditive = builder.notAdditive(spec.dataset());
        if (figures.stream().anyMatch(c -> notAdditive.contains(c.key()))) {
            return Optional.empty();
        }
        List<SpecColumn> balances = figures.stream().filter(c -> c.measure() != null && c.measure().op() == MeasureOp.DIFF).toList();
        Set<String> right = (balances.isEmpty() ? figures : balances).stream().map(SpecColumn::key).collect(Collectors.toSet());
        LinkedHashSet<String> columns = sheet.columns().stream().map(SpecColumn::key).filter(key -> kept.contains(key) || right.contains(key))
                .collect(Collectors.toCollection(LinkedHashSet::new));
        SpecPatch patch = changed(spec, sheet, s -> s.columns(columns)
                .sort(s.getSort() == null ? null : s.getSort().stream().filter(k -> columns.contains(k.getKey())).toList())
                .splitBy(columns.contains(s.getSplitBy()) ? s.getSplitBy() : null));
        if (right.isEmpty() || !works(spec, patch)) {
            return Optional.empty();
        }
        String text = Messages.text(spec.locale(), kept.stream().anyMatch(products::contains) ? "HCM_CHAT_OPTION_BY_AREA_PRODUCT"
                : "HCM_CHAT_OPTION_BY_AREA", Map.of());
        return Optional.of(question(spec, FEWER_GROUPS, KindEnum.GROUP, turn, Map.of()).options(List.of(option("by_area", text).specPatch(patch))));
    }

    private Optional<ReportQuestion> summary(ResolvedSpec spec, int turn) {
        String dataset = SUMMARY_DATASETS.get(spec.datasetKey());
        if (dataset == null || spec.sheets().stream().anyMatch(sheet -> !sheet.groupBy().isEmpty())) {
            return Optional.empty();
        }
        return config.templates().stream().filter(t -> t.enabled() && dataset.equals(t.dataset())
                && t.sheets().getFirst().layout() == Layout.AGGREGATE).map(t -> summaryOf(spec, t)).filter(s -> resolved(spec, s).isPresent())
                .findFirst().map(s -> question(spec, SUMMARY, KindEnum.SUMMARY, turn, Map.of()).options(List.of(
                        option("summary", Messages.text(spec.locale(), "HCM_CHAT_OPTION_SUMMARY", Map.of())).spec(s))));
    }

    private static ReportSpec summaryOf(ResolvedSpec spec, Template summary) {
        ReportSpec from = spec.toSpec();
        Set<String> takes = summary.filters().stream().map(FilterRef::key).collect(Collectors.toSet());
        Map<String, FilterValue> filters = new LinkedHashMap<>();
        spec.filters().values().stream().filter(f -> f.explicit() && takes.contains(f.key()))
                .forEach(f -> filters.put(f.key(), from.getFilters().get(f.key())));
        ReportFormat format = from.getFormat() != null && summary.output().formats().contains(from.getFormat().getValue()) ? from.getFormat()
                : ReportFormat.fromValue(summary.output().formats().getFirst());
        return new ReportSpec().tenantId(from.getTenantId()).contextId(from.getContextId()).templateCode(summary.code())
                .boundaryCodes(from.getBoundaryCodes()).filters(filters.isEmpty() ? null : filters).format(format)
                .locale(from.getLocale()).timezone(from.getTimezone());
    }

    private static SpecPatch filtered(String key, FilterValue value) {
        return new SpecPatch().filters(Map.of(key, value));
    }

    private static SpecPatch changed(ResolvedSpec spec, ResolvedSheet sheet, UnaryOperator<SheetSpec> change) {
        return new SpecPatch().sheets(spec.toSpec().getSheets().stream()
                .map(s -> s.getKey().equals(sheet.key()) ? change.apply(s) : s).toList());
    }

    private boolean works(ResolvedSpec spec, SpecPatch patch) {
        return patched(spec, patch).isPresent();
    }

    private Optional<ResolvedSpec> patched(ResolvedSpec spec, SpecPatch patch) {
        ReportSpec next = spec.toSpec();
        if (patch.getSheets() != null && !patch.getSheets().isEmpty()) {
            next.sheets(patch.getSheets());
        }
        if (patch.getFilters() != null) {
            Map<String, FilterValue> filters = new LinkedHashMap<>(next.getFilters() == null ? Map.of() : next.getFilters());
            filters.putAll(patch.getFilters());
            next.filters(filters);
        }
        return resolved(spec, next);
    }

    /** Resolves the spec for the same caller and builds its queries, without running them. */
    private Optional<ResolvedSpec> resolved(ResolvedSpec spec, ReportSpec next) {
        try {
            ResolvedSpec resolved = specs.resolve(next, spec.scope());
            resolved.sheets().forEach(sheet -> builder.count(resolved, sheet));
            return Optional.of(resolved);
        } catch (ReportException e) {
            return Optional.empty();
        }
    }

    private Map<String, String> labels(ResolvedSpec spec, Collection<String> codes) {
        try {
            return localization.labels(spec.scope().tenantId(), spec.locale(), List.copyOf(codes));
        } catch (ReportException e) {
            return Messages.of(spec.locale());
        }
    }

    private static String ask(String key) {
        return ASK + key.toUpperCase();
    }

    private static ReportQuestion question(ResolvedSpec spec, String key, KindEnum kind, int turn, Map<String, String> values) {
        return new ReportQuestion(key, kind, Messages.varied(spec.locale(), ask(key), turn, values)).input(InputEnum.OPTIONS).options(List.of());
    }

    private static ReportQuestionOption option(String code, String text) {
        return new ReportQuestionOption(code, text.length() <= MAX_OPTION ? text : text.substring(0, MAX_OPTION - 1).stripTrailing() + "…");
    }
}
