package org.egov.hcm.report.core.query;

import static org.egov.hcm.report.port.AnalyticsStorePort.CAMPAIGN;
import static org.egov.hcm.report.port.AnalyticsStorePort.CONTEXT;
import static org.egov.hcm.report.port.AnalyticsStorePort.SCOPE_CODES;
import static org.egov.hcm.report.port.AnalyticsStorePort.TENANT;

import java.time.Clock;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.egov.hcm.report.adapter.projecttree.ProjectTree;
import org.egov.hcm.report.core.config.TemplateCatalog.Column;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnSource;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnType;
import org.egov.hcm.report.core.config.TemplateCatalog.Dataset;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterType;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.Measure;
import org.egov.hcm.report.core.config.TemplateCatalog.MeasureOp;
import org.egov.hcm.report.core.config.TemplateCatalog.Operand;
import org.egov.hcm.report.core.config.TemplateCatalog.PersonalData;
import org.egov.hcm.report.core.config.TemplateCatalog.PivotBy;
import org.egov.hcm.report.core.config.TemplateCatalog.RowRule;
import org.egov.hcm.report.core.config.TemplateCatalog.SortKey;
import org.egov.hcm.report.core.config.TemplateCatalog.ValueOption;
import org.egov.hcm.report.core.spec.FilterSetting;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecColumn;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.model.RowFilter;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;

@Component
@EnableConfigurationProperties(QueryProperties.class)
public class QueryBuilder {

    private static final Pattern NAME = Pattern.compile("[a-z_][a-z0-9_]*");
    private static final Pattern TABLE = Pattern.compile("[a-z_][a-z0-9_]*\\.[a-z_][a-z0-9_]*");
    private static final String SCOPE_COLUMN = "boundary";
    private static final String INDIVIDUAL = "individual";
    private static final Map<String, String> INDIVIDUAL_FIELDS = Map.of(
            "name", "argMax(given_name, row_version)",
            "dateOfBirth", "argMax(date_of_birth, row_version)",
            "gender", "argMax(gender, row_version)",
            "mobileNumber", "argMax(mobile_number, row_version)",
            "age", "age('year', argMax(date_of_birth, row_version), today())");
    private static final Set<ColumnType> NUMERIC = Set.of(ColumnType.INTEGER, ColumnType.DECIMAL, ColumnType.PERCENT);
    /** How a column with two listed values may be stored: the first value is a true flag or a count, the second a false one. */
    public static final String TRUE_FLAG = "true|[1-9][0-9]*";
    public static final String FALSE_FLAG = "false|0";

    private static final PersonalData ALWAYS = new PersonalData(true, null, null);

    public record Window(long offset, long limit) {
    }

    public record Slice(String splitValue, List<Object> pivotValues) {

        public static final Slice WHOLE = new Slice(null, List.of());

        public Slice {
            pivotValues = List.copyOf(pivotValues);
        }
    }

    public enum Dimension { SPLIT, PIVOT }

    private final ConfigPort config;
    private final ProjectTree tree;
    private final Map<String, String> databases;
    private final Map<String, String> tables;
    private final int maxSlices;
    private final Map<String, DatasetBuilder> builders;

    public QueryBuilder(ConfigPort config, QueryProperties properties, ProjectTree tree, Clock clock) {
        this.config = config;
        this.tree = tree;
        this.builders = Map.of(
                "coverage", new CoverageBuilder(tree, properties.coverage()),
                "household_coverage", new HouseholdCoverageBuilder(),
                "registration_anomalies", new RegistrationAnomaliesBuilder(),
                "stock_totals", new StockTotalsBuilder(),
                "sync_status", new SyncStatusBuilder(clock));
        this.maxSlices = properties.maxSlices();
        properties.databaseOverrides().forEach((from, to) -> {
            if (!NAME.matcher(from).matches() || !NAME.matcher(to).matches()) {
                throw new IllegalStateException("report.query.database-overrides: " + from + " is not a database name");
            }
        });
        properties.tables().forEach((key, table) -> {
            if (!TABLE.matcher(table).matches()) {
                throw new IllegalStateException("report.query.tables." + key + " is not a database.table name");
            }
        });
        builders.values().stream().flatMap(builder -> builder.tables().stream()).forEach(key -> {
            if (!properties.tables().containsKey(key)) {
                throw new IllegalStateException("report.query.tables." + key + " is not set");
            }
        });
        if (!properties.tables().containsKey(INDIVIDUAL)) {
            throw new IllegalStateException("report.query.tables." + INDIVIDUAL + " is not set");
        }
        this.databases = properties.databaseOverrides();
        this.tables = properties.tables();
    }

    public Query rows(ResolvedSpec spec, ResolvedSheet sheet, Window window) {
        return rows(spec, sheet, Slice.WHOLE, window);
    }

    public Query rows(ResolvedSpec spec, ResolvedSheet sheet, Slice slice, Window window) {
        Build build = new Build(spec, sheet, slice);
        String sql = build.select() + "\nORDER BY " + build.orderBy();
        if (window != null) {
            build.params.put("part_limit", window.limit());
            build.params.put("part_offset", window.offset());
            sql += "\nLIMIT {part_limit:UInt64} OFFSET {part_offset:UInt64}";
        }
        return new Query(sql, build.params, build.outputs);
    }

    public Query count(ResolvedSpec spec, ResolvedSheet sheet) {
        return count(spec, sheet, Slice.WHOLE);
    }

    public Query count(ResolvedSpec spec, ResolvedSheet sheet, Slice slice) {
        Build build = new Build(spec, sheet, slice);
        return new Query("SELECT count() AS n FROM (\n" + build.select() + "\n)", build.params, List.of());
    }

    public Query values(ResolvedSpec spec, ResolvedSheet sheet, Dimension dimension) {
        Build build = new Build(spec, sheet, null);
        String value = dimension == Dimension.SPLIT ? "toString(" + build.splitExpression() + ")" : build.pivotExpression();
        build.params.put("slice_limit", maxSlices + 1L);
        return new Query("SELECT DISTINCT " + value + " AS v\n" + build.from() + "\nWHERE " + build.where()
                + "\nORDER BY v\nLIMIT {slice_limit:UInt64}", build.params, List.of());
    }

    public Query boundaries(ResolvedSpec spec, ResolvedSheet sheet) {
        Build build = new Build(spec, sheet, null);
        List<String> fields = sheet.column(SCOPE_COLUMN).orElseThrow().boundaryFields();
        String codes = fields.subList(spec.scope().level() - 1, Math.min(sheet.boundaryLevel(), fields.size())).stream()
                .map(field -> "toString(" + field + ")").collect(Collectors.joining(", "));
        return new Query("SELECT DISTINCT arrayJoin([" + codes + "]) AS v\n" + build.from() + "\nWHERE " + build.where(),
                build.params, List.of());
    }

    public int maxSlices() {
        return maxSlices;
    }

    public Set<String> notAdditive(Dataset dataset) {
        DatasetBuilder builder = dataset.builder() == null ? null : builders.get(dataset.builder());
        return builder == null ? Set.of() : builder.notAdditive();
    }

    final class Build {

        final ResolvedSpec spec;
        final ResolvedSheet sheet;
        final Dataset dataset;
        final Map<String, Object> params = new LinkedHashMap<>();
        final List<OutputColumn> outputs = new ArrayList<>();
        final List<String> expressions = new ArrayList<>();
        final Map<String, String> lookupAliases = new LinkedHashMap<>();
        final Map<String, List<String>> lookupFields = new LinkedHashMap<>();
        final Set<String> conditions = new LinkedHashSet<>();
        final List<String> grouped = new ArrayList<>();
        final boolean aggregate;
        final boolean pivot;
        final Slice slice;
        final List<String> groupKeys;
        final DatasetBuilder builder;
        String relation;

        Build(ResolvedSpec spec, ResolvedSheet sheet, Slice slice) {
            this.spec = spec;
            this.sheet = sheet;
            this.slice = slice;
            this.dataset = spec.dataset();
            this.aggregate = sheet.layout() != Layout.LIST;
            this.pivot = sheet.layout() == Layout.PIVOT;
            this.groupKeys = pivot && sheet.groupBy().isEmpty()
                    ? sheet.columns().stream().filter(c -> c.repeatPer() == null).map(SpecColumn::key).limit(1).toList()
                    : sheet.groupBy();
            this.builder = dataset.builder() == null ? null : builders.get(dataset.builder());
            if (dataset.builder() != null && builder == null) {
                throw ReportException.invalidSpec("This dataset is not available yet.", Map.of("dataset", spec.datasetKey()));
            }
            if (slice != null) {
                columns();
            }
        }

        String bind(String type, Object value) {
            String name = "p" + (params.size() + 1);
            params.put(name, value);
            return "{" + name + ":" + type + "}";
        }

        String timezone() {
            params.putIfAbsent("tz", spec.timezone().getId());
            return "{tz:String}";
        }

        void add(String expression, OutputColumn column) {
            expressions.add(expression);
            outputs.add(column);
        }

        String alias() {
            return "_c" + (outputs.size() + 1);
        }

        void columns() {
            List<SpecColumn> columns = sheet.columns();
            for (int i = 0; i < columns.size(); i++) {
                SpecColumn column = columns.get(i);
                if (column.boundary()) {
                    for (int level = spec.scope().level(); level <= sheet.boundaryLevel(); level++) {
                        List<String> fields = column.boundaryFields();
                        String type = config.boundaryTypes().get(level - 1);
                        addValue(column, fields != null && level <= fields.size() ? fields.get(level - 1) : "NULL",
                                output(column, type, type));
                    }
                } else if (column.repeatPer() != null) {
                    if (!pivot || !column.repeatPer().name().equals(sheet.pivotBy().name())) {
                        throw unsupported(column.key(), "repeats per " + column.repeatPer().name().toLowerCase()
                                + " and needs a pivot sheet by the same");
                    }
                    int end = i;
                    while (end + 1 < columns.size() && columns.get(end + 1).repeatPer() == column.repeatPer()) {
                        end++;
                    }
                    List<SpecColumn> run = columns.subList(i, end + 1);
                    for (Object value : slice.pivotValues()) {
                        for (SpecColumn repeated : run) {
                            add(repeated(repeated, value), output(repeated, repeated.definition().labelCode(), value.toString()));
                        }
                    }
                    i = end;
                } else {
                    addValue(column, expression(column), output(column, column.definition().labelCode(), null));
                }
            }
            Set<String> selected = sheet.columns().stream().map(SpecColumn::key).collect(Collectors.toSet());
            for (String condition : conditions) {
                if (!selected.contains(condition)) {
                    var definition = config.column(condition).orElseThrow();
                    if (aggregate) {
                        grouped.add(alias());
                    }
                    add(field(condition), new OutputColumn(alias(), condition, definition.labelCode(), definition.type(),
                            null, null, null, true));
                }
            }
        }

        void addValue(SpecColumn column, String expression, OutputColumn output) {
            if (!aggregate) {
                add(expression, output);
            } else if (groupKeys.contains(column.key())) {
                grouped.add(output.alias());
                add(expression, output);
            } else {
                add(total(column, expression), output);
            }
        }

        String total(SpecColumn column, String expression) {
            if (column.measure() != null || "NULL".equals(expression)
                    || column.source() != null && column.source().field() != null && column.source().field().startsWith("sum(")) {
                return expression;
            }
            return !pivot && NUMERIC.contains(column.definition().type()) ? "sum(" + expression + ")" : "max(" + expression + ")";
        }

        String repeated(SpecColumn column, Object value) {
            String expression = expression(column);
            if ("NULL".equals(expression)) {
                return expression;
            }
            String bound = sheet.pivotBy() == PivotBy.CYCLE ? bind("Int64", ((Number) value).longValue())
                    : bind("Date", value.toString());
            return (NUMERIC.contains(column.definition().type()) ? "sumIf(" : "maxIf(") + expression + ", "
                    + pivotExpression() + " = " + bound + ")";
        }

        String pivotExpression() {
            if (sheet.pivotBy() == PivotBy.CYCLE && dataset.cycleField() != null) {
                return "toInt64(" + dataset.cycleField() + ")";
            }
            if (sheet.pivotBy() == PivotBy.CAMPAIGN_DAY && sheet.dateField() != null) {
                return "toDate(" + dataset.dateFields().get(sheet.dateField()) + ", " + timezone() + ")";
            }
            throw ReportException.invalidSpec("The dataset has nothing to pivot this sheet on.", Map.of("sheet", sheet.key()));
        }

        String splitExpression() {
            SpecColumn column = sheet.column(sheet.splitBy() == null ? "" : sheet.splitBy())
                    .orElseThrow(() -> ReportException.invalidSpec("The sheet is split by something that is not one of its columns.",
                            Map.of("sheet", sheet.key())));
            if (column.boundary()) {
                boolean chosen = sheet.filters().values().stream().anyMatch(f -> f.type() == FilterType.BOUNDARY_LEVEL);
                int level = chosen ? sheet.boundaryLevel() : Math.min(spec.scope().level() + 1, sheet.boundaryLevel());
                List<String> fields = column.boundaryFields();
                if (fields == null || level > fields.size()) {
                    throw unsupported(column.key(), "has no column at the level to split by");
                }
                return fields.get(level - 1);
            }
            ColumnSource source = column.source();
            if (source == null || source.field() == null || source.field().startsWith("sum(") || column.repeatPer() != null) {
                throw unsupported(column.key(), "cannot split a sheet");
            }
            return source.field();
        }

        OutputColumn output(SpecColumn column, String labelCode, String repeatValue) {
            return new OutputColumn(alias(), column.key(), labelCode, column.definition().type(),
                    column.definition().format(), repeatValue, personalData(column), false);
        }

        PersonalData personalData(SpecColumn column) {
            if (column.source() != null && column.source().lookup() != null) {
                return ALWAYS;
            }
            PersonalData rule = column.definition().personalData();
            if (rule == null || !rule.always() && rule.when() == null) {
                return null;
            }
            if (rule.when() != null) {
                ColumnSource condition = dataset.columns().get(rule.when());
                if (condition == null || condition.field() == null) {
                    return ALWAYS;
                }
                conditions.add(rule.when());
            }
            return rule;
        }

        String expression(SpecColumn column) {
            if (column.measure() != null) {
                return measure(column.measure(), aggregate ? this::summed : this::operand);
            }
            ColumnSource source = column.source();
            if (source == null) {
                return "NULL";
            }
            if (source.lookup() != null) {
                return lookup(column.key(), source);
            }
            if (!aggregate && source.field().startsWith("sum(")) {
                throw unsupported(column.key(), "is a total and needs an aggregate sheet");
            }
            return column.definition().type() == ColumnType.DATETIME
                    ? "toTimeZone(" + source.field() + ", " + timezone() + ")"
                    : source.field();
        }

        String operand(String key) {
            ColumnSource source = dataset.columns().get(key);
            if (source != null && source.lookup() != null) {
                throw unsupported(key, "is looked up and cannot be used in a measure");
            }
            return source == null ? "NULL" : source.field();
        }

        String summed(String key) {
            String field = operand(key);
            return "NULL".equals(field) || field.startsWith("sum(") ? field : "sum(" + field + ")";
        }

        String measure(Measure measure, Function<String, String> operand) {
            List<String> parts = new ArrayList<>();
            for (Operand of : measure.of()) {
                parts.add(of.number() != null ? bind("Float64", of.number().doubleValue())
                        : "(" + of.keys().stream().map(operand).collect(Collectors.joining(" + ")) + ")");
            }
            if (measure.op() != MeasureOp.SUM && parts.size() != 2) {
                throw new IllegalStateException("measure " + measure.key() + " needs two operands");
            }
            String ratio = (measure.scale() == null ? "" : bind("Float64", measure.scale().doubleValue()) + " * ")
                    + parts.get(0) + " / nullIf(" + parts.getLast() + ", 0)";
            return switch (measure.op()) {
                case SUM -> "(" + String.join(" + ", parts) + ")";
                case DIFF -> "(" + parts.get(0) + " - " + parts.get(1) + ")";
                case RATIO -> ratio;
                case CHANGE -> "(" + ratio + " - lagInFrame(toNullable(" + ratio + ")) OVER (" + previousCycle(measure) + "))";
            };
        }

        private String previousCycle(Measure measure) {
            if (sheet.layout() != Layout.AGGREGATE || dataset.cycleField() == null) {
                throw unsupported(measure.key(), "needs an aggregate sheet with cycles");
            }
            List<String> areas = new ArrayList<>();
            for (SpecColumn column : sheet.columns()) {
                if (!groupKeys.contains(column.key())) {
                    continue;
                }
                if (column.boundary()) {
                    areas.addAll(column.boundaryFields().subList(spec.scope().level() - 1, sheet.boundaryLevel()));
                } else if (!dataset.cycleField().equals(column.source().field())) {
                    areas.add(expression(column));
                }
            }
            return (areas.isEmpty() ? "" : "PARTITION BY " + String.join(", ", areas) + " ")
                    + "ORDER BY " + dataset.cycleField() + " ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW";
        }

        String lookup(String key, ColumnSource source) {
            String[] parts = source.lookup().split("\\.");
            if (!INDIVIDUAL.equals(parts[0]) || !INDIVIDUAL_FIELDS.containsKey(parts[1])) {
                throw unsupported(key, "is looked up from a source that is not supported");
            }
            String alias = lookupAliases.computeIfAbsent(source.ref(), ref -> "l" + (lookupAliases.size() + 1));
            List<String> fields = lookupFields.computeIfAbsent(source.ref(), ref -> new ArrayList<>());
            if (!fields.contains(parts[1])) {
                fields.add(parts[1]);
            }
            return alias + ".f" + (fields.indexOf(parts[1]) + 1);
        }

        String field(String key) {
            return dataset.columns().get(key).field();
        }

        String select() {
            List<String> selects = new ArrayList<>();
            for (int i = 0; i < outputs.size(); i++) {
                selects.add(expressions.get(i) + " AS " + outputs.get(i).alias());
            }
            String sql = "SELECT " + String.join(",\n    ", selects) + "\n" + from() + "\nWHERE " + where();
            if (aggregate && !grouped.isEmpty()) {
                sql += "\nGROUP BY " + String.join(", ", grouped);
            }
            return filtered(sql);
        }

        /** The sheet's row filter, on the grouped figures. The column comes from the catalog and the value is bound. */
        private String filtered(String sql) {
            RowFilter filter = sheet.rowFilter();
            if (filter == null) {
                return sql;
            }
            String alias = outputs.stream().filter(o -> o.code().equals(filter.getColumn()) && !o.hidden()).findFirst()
                    .orElseThrow().alias();
            String sign = switch (filter.getOp()) {
                case LT -> "<";
                case LE -> "<=";
                case GT -> ">";
                case GE -> ">=";
            };
            return "SELECT * FROM (\n" + sql + "\n)\nWHERE " + alias + " " + sign + " "
                    + bind("Float64", filter.getValue().doubleValue());
        }

        String from() {
            StringBuilder from = new StringBuilder("FROM ").append(main());
            if (dataset.join() != null) {
                if (dataset.alias() == null) {
                    throw new IllegalStateException("dataset " + spec.datasetKey() + " joins without an alias");
                }
                String joined = dataset.join().alias();
                from.append("\nLEFT JOIN (SELECT * FROM ").append(withAreas(dataset.join().source())).append(" AS ").append(joined)
                        .append(" WHERE ").append(scope(joined + "."))
                        .append(") AS ").append(joined).append(" ON ")
                        .append(dataset.join().on().stream().map(key -> dataset.alias() + "." + key + " = " + joined + "." + key)
                                .collect(Collectors.joining(" AND ")));
            }
            lookupAliases.forEach((ref, alias) -> {
                List<String> fields = lookupFields.get(ref);
                List<String> values = new ArrayList<>();
                for (int i = 0; i < fields.size(); i++) {
                    values.add(INDIVIDUAL_FIELDS.get(fields.get(i)) + " AS f" + (i + 1));
                }
                from.append("\nLEFT JOIN (SELECT client_reference_id AS ref, ").append(String.join(", ", values))
                        .append(" FROM ").append(table(tables.get(INDIVIDUAL)))
                        .append(" WHERE tenant_id = ").append(TENANT)
                        .append(" AND client_reference_id IN (SELECT ").append(ref).append(" FROM ").append(main())
                        .append(" WHERE ").append(mainScope()).append(")")
                        .append(" GROUP BY client_reference_id) AS ").append(alias)
                        .append(" ON ").append(alias).append(".ref = ").append(ref);
            });
            return from.toString();
        }

        String main() {
            if (builder == null) {
                return withAreas(dataset.source()) + " AS " + (dataset.alias() == null ? "m" : dataset.alias());
            }
            if (relation == null) {
                relation = "(" + builder.relation(this) + ") AS b";
            }
            return relation;
        }

        ResolvedSpec spec() {
            return spec;
        }

        ResolvedSheet sheet() {
            return sheet;
        }

        String mainTable() {
            if (dataset.source() == null) {
                throw new IllegalStateException("dataset " + spec.datasetKey() + " has no source for its builder");
            }
            return withAreas(dataset.source());
        }

        String withAreas(String qualified) {
            List<String> levels = dataset.boundaryColumns().get(SCOPE_COLUMN);
            if (dataset.projectColumn() == null) {
                if (dataset.rootColumn() == null) {
                    return table(qualified);
                }
                String top = name(levels.getFirst());
                // Without a project only the top area of the campaign is certain, so lower scopes never see such a row.
                return "(SELECT t.* REPLACE(if(t." + top + " != '', toString(t." + top + "), ifNull((SELECT any(codes[1]) FROM "
                        + tree.projects() + " WHERE length(codes) = 1), '')) AS " + top + ") FROM " + table(qualified) + " AS t WHERE t."
                        + name(dataset.tenantColumn()) + " = " + TENANT + " AND " + campaign("t.") + ")";
            }
            String filled = IntStream.range(0, levels.size()).mapToObj(i -> {
                String level = name(levels.get(i));
                return "if(t." + level + " != '', toString(t." + level + "), a.codes[" + (i + 1) + "]) AS " + level;
            }).collect(Collectors.joining(", "));
            return "(SELECT t.* REPLACE(" + CAMPAIGN + " AS " + name(dataset.campaignColumn()) + ", " + filled + ") FROM " + table(qualified) + " AS t LEFT JOIN (SELECT project_id, codes FROM "
                    + tree.projects() + ") AS a ON a.project_id = toString(t." + name(dataset.projectColumn()) + ")"
                    + " WHERE t." + name(dataset.tenantColumn()) + " = " + TENANT + " AND " + campaign("t.") + ")";
        }

        String areaTable(String key) {
            return withAreas(tables.get(key));
        }

        String campaign(String prefix) {
            String number = prefix + name(dataset.campaignColumn()) + " = " + CAMPAIGN;
            if (dataset.rootColumn() == null) {
                return number;
            }
            String root = prefix + name(dataset.rootColumn());
            return "(" + root + " = " + CONTEXT + " OR " + root + " = '' AND " + number + ")";
        }

        String configuredTable(String key) {
            return table(tables.get(key));
        }

        List<String> levels() {
            return dataset.boundaryColumns().get(SCOPE_COLUMN).subList(0, sheet.boundaryLevel()).stream()
                    .map(QueryBuilder::name).toList();
        }

        String scope(String prefix) {
            return prefix + name(dataset.tenantColumn()) + " = " + TENANT + " AND " + campaign(prefix)
                    + " AND has(" + SCOPE_CODES + ", " + prefix + name(scopeField()) + ")";
        }

        FilterSetting filter(FilterType type) {
            return sheet.filters().values().stream().filter(f -> f.type() == type).findFirst().orElse(null);
        }

        FilterSetting filter(String key) {
            return sheet.filters().get(key);
        }

        String dateRange(String field) {
            FilterSetting range = filter(FilterType.DATE_RANGE);
            List<String> conditions = new ArrayList<>();
            String day = range == null ? null : "toDate(" + field + ", " + timezone() + ")";
            if (range != null && range.from() != null) {
                conditions.add(day + " >= " + bind("Date", range.from().toString()));
            }
            if (range != null && range.to() != null) {
                conditions.add(day + " <= " + bind("Date", range.to().toString()));
            }
            return conditions.stream().map(c -> " AND " + c).collect(Collectors.joining());
        }

        String scopeField() {
            List<String> fields = dataset.boundaryColumns().get(SCOPE_COLUMN);
            int level = spec.scope().level();
            if (fields == null || level > fields.size()) {
                throw ReportException.invalidSpec("The dataset has no column for the boundary level of your scope.",
                        Map.of("dataset", spec.datasetKey()));
            }
            return fields.get(level - 1);
        }

        String mainScope() {
            return builder == null ? scope(dataset.alias() == null ? "" : dataset.alias() + ".")
                    : "b.tenant_id = " + TENANT + " AND has(" + SCOPE_CODES + ", b." + name(scopeField()) + ")";
        }

        String where() {
            List<String> where = new ArrayList<>(List.of(mainScope()));
            if (slice != null && slice.splitValue() != null) {
                where.add("toString(" + splitExpression() + ") = " + bind("String", slice.splitValue()));
            }
            for (FilterSetting filter : sheet.filters().values()) {
                if (builder != null && builder.filters().contains(filter.key())) {
                    continue;
                }
                if (builder != null && filter.explicit() && filter.column() == null && filter.type() != FilterType.DATE_RANGE
                        && filter.type() != FilterType.CYCLE && filter.type() != FilterType.BOUNDARY_LEVEL) {
                    throw ReportException.invalidSpec("This filter cannot be applied to the dataset.",
                            Map.of("field", "filters." + filter.key()));
                }
                switch (filter.type()) {
                    case DATE_RANGE -> {
                        String range = dateRange(dataset.dateFields().get(sheet.dateField()));
                        if (!range.isEmpty()) {
                            where.add(range.substring(" AND ".length()));
                        }
                    }
                    case CYCLE -> where.add("has(" + bind("Array(Int64)", filter.values()) + ", toInt64("
                            + dataset.cycleField() + "))");
                    default -> {
                        Map<String, List<RowRule>> rules = dataset.filterValues().get(filter.key());
                        if (rules != null) {
                            where.add(filter.values().stream().flatMap(value -> rules.get(value.toString()).stream())
                                    .map(this::rule).collect(Collectors.joining(" OR ", "(", ")")));
                        } else if (filter.column() != null) {
                            // Catalog columns can be arrays or non-text, so values are compared as text on a flattened array.
                            where.add("hasAny(" + bind("Array(String)", filter.values().stream().map(Object::toString).toList())
                                    + ", arrayMap(x -> " + listed(filter.column()) + ", arrayFlatten([" + field(filter.column()) + "])))");
                        }
                    }
                }
            }
            return String.join("\n  AND ", where);
        }

        private String rule(RowRule rule) {
            String when = rule.when().entrySet().stream().map(this::oneOf).collect(Collectors.joining(" AND "));
            return "(" + when + rule.unless().entrySet().stream().map(entry -> " AND NOT " + oneOf(entry)).collect(Collectors.joining()) + ")";
        }

        private String oneOf(Map.Entry<String, List<String>> values) {
            return "has(" + bind("Array(String)", values.getValue()) + ", toString(" + field(values.getKey()) + "))";
        }

        private String listed(String column) {
            List<ValueOption> options = config.column(column).map(Column::valueSet).flatMap(config::valueSet).orElse(List.of());
            return options.size() != 2 ? "toString(x)" : "multiIf(match(toString(x), '^(" + TRUE_FLAG + ")$'), "
                    + bind("String", options.getFirst().value()) + ", match(toString(x), '^(" + FALSE_FLAG + ")$'), "
                    + bind("String", options.getLast().value()) + ", toString(x))";
        }

        String orderBy() {
            List<String> order = new ArrayList<>();
            Set<String> used = new LinkedHashSet<>();
            for (SortKey key : sheet.sort()) {
                outputs.stream().filter(o -> o.code().equals(key.key()) && !o.hidden()).forEach(o -> {
                    if (used.add(o.alias())) {
                        order.add(o.alias() + " " + key.dir().name());
                    }
                });
            }
            boolean personalAllowed = Boolean.TRUE.equals(spec.scope().role().personalData());
            List<String> personal = new ArrayList<>();
            for (OutputColumn output : outputs) {
                if (!personalAllowed && output.personalData() != null) {
                    personal.add(output.alias());
                } else if (used.add(output.alias())) {
                    order.add(output.alias() + " ASC");
                }
            }
            if (!personal.isEmpty()) {
                // A hash keeps the order total without ordering rows by values the role sees masked.
                order.add("cityHash64(toString(tuple(" + String.join(", ", personal) + "))) ASC");
            }
            return String.join(", ", order);
        }
    }

    private String source(String qualified) {
        return table(qualified);
    }

    private String table(String qualified) {
        int dot = qualified.indexOf('.');
        String database = qualified.substring(0, dot);
        return databases.getOrDefault(database, database) + qualified.substring(dot);
    }

    private static String name(String column) {
        return column.substring(column.lastIndexOf('.') + 1);
    }

    private static ReportException unsupported(String column, String why) {
        return ReportException.invalidSpec("Column " + column + " " + why + ".", Map.of("column", column));
    }
}
