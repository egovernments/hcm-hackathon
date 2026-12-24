package org.egov.hcm.report.core.config;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.math.BigDecimal;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

public record TemplateCatalog(
        @JsonProperty(required = true) String version,
        @JsonProperty(required = true) Config config,
        @JsonProperty(required = true) List<CampaignType> campaignTypes,
        @JsonProperty(required = true) Map<String, List<ValueOption>> valueSets,
        @JsonProperty(required = true) Map<String, Filter> filters,
        @JsonProperty(required = true) Map<String, Column> columns,
        @JsonProperty(required = true) Map<String, Dataset> datasets,
        @JsonProperty(required = true) List<Template> templates) {

    public TemplateCatalog {
        campaignTypes = list(campaignTypes);
        valueSets = map(valueSets);
        filters = map(filters);
        columns = map(columns);
        datasets = map(datasets);
        templates = list(templates);
    }

    public record Config(
            @JsonProperty(required = true) Localization localization,
            @JsonProperty(required = true) PersonalDataMask personalData,
            Excel excel,
            Note boundary,
            Note repeat,
            Note inheritance,
            @JsonProperty(required = true) Defaults defaults) {
    }

    public record Localization(
            @JsonProperty(required = true) String service,
            String searchPath,
            @JsonProperty(required = true) String module,
            String note) {
    }

    public record PersonalDataMask(
            @JsonProperty(required = true) Boolean maskUnlessAllowed,
            @JsonProperty(required = true) String mask) {
    }

    public record Excel(Boolean freezeHeader, Boolean autoFilter, Integer maxSheetNameLength) {
    }

    public record Note(String note) {
    }

    public record Defaults(
            @JsonProperty(required = true) Access access,
            @JsonProperty(required = true) Output output,
            @JsonProperty(required = true) Schedule schedule,
            @JsonProperty(required = true) Delivery delivery) {
    }

    public record CampaignType(
            @JsonProperty(required = true) String code,
            @JsonProperty(required = true) String labelCode,
            List<String> projectTypes) {

        public CampaignType {
            projectTypes = projectTypes == null ? List.of() : List.copyOf(projectTypes);
        }
    }

    public record ValueOption(
            @JsonProperty(required = true) String value,
            @JsonProperty(required = true) String labelCode) {
    }

    public enum FilterType { CAMPAIGN, BOUNDARY, BOUNDARY_LEVEL, DATE_RANGE, CYCLE, USER, FACILITY, CHECKLIST, ENUM, TEXT, INTEGER }

    public record Filter(
            @JsonProperty(required = true) String labelCode,
            @JsonProperty(required = true) FilterType type,
            Boolean required,
            Boolean multiple,
            @JsonProperty("default") Object defaultValue,
            String valueSet,
            String valuesFrom) {
    }

    public enum ColumnType { STRING, INTEGER, DECIMAL, PERCENT, BOOLEAN, DATE, DATETIME, ENUM, LIST }

    public record Column(
            @JsonProperty(required = true) String labelCode,
            @JsonProperty(required = true) ColumnType type,
            PersonalData personalData,
            String format,
            String valueSet,
            String valuesFrom,
            Repeat repeat) {
    }

    public record PersonalData(boolean always, String when, String is) {

        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        static PersonalData of(Object value) {
            if (value instanceof Boolean flag) {
                return new PersonalData(flag, null, null);
            }
            if (value instanceof Map<?, ?> rule && rule.keySet().equals(Set.of("when", "is"))
                    && rule.get("when") instanceof String when && rule.get("is") instanceof String is) {
                return new PersonalData(false, when, is);
            }
            throw new IllegalArgumentException("personalData must be true, false or {when, is}");
        }
    }

    public enum RepeatPer { BOUNDARY_LEVEL, CYCLE, CAMPAIGN_DAY, CHECKLIST_QUESTION }

    public record Repeat(
            @JsonProperty(required = true) RepeatPer per,
            String placeholder,
            String alsoPer,
            String reasonPlaceholder,
            String labelFrom,
            String order) {
    }

    public enum Store { CLICKHOUSE, POSTGRES }

    public record Dataset(
            @JsonProperty(required = true) String labelCode,
            @JsonProperty(required = true) Store store,
            @JsonProperty(required = true) String source,
            String builder,
            String alias,
            Join join,
            @JsonProperty(required = true) String tenantColumn,
            @JsonProperty(required = true) String campaignColumn,
            String rootColumn,
            String projectColumn,
            @JsonProperty(required = true) Map<String, List<String>> boundaryColumns,
            @JsonProperty(required = true) Map<String, String> dateFields,
            String cycleField,
            List<SortKey> defaultSort,
            @JsonProperty(required = true) Map<String, ColumnSource> columns,
            Map<String, Map<String, List<RowRule>>> filterValues) {

        public Dataset {
            boundaryColumns = map(boundaryColumns);
            dateFields = map(dateFields);
            defaultSort = defaultSort == null ? List.of() : List.copyOf(defaultSort);
            columns = map(columns);
            filterValues = filterValues == null ? Map.of() : map(filterValues);
        }

        public boolean available() {
            return source != null || builder != null;
        }
    }

    public record RowRule(@JsonProperty(required = true) Map<String, List<String>> when, Map<String, List<String>> unless) {

        public RowRule {
            when = map(when);
            unless = unless == null ? Map.of() : map(unless);
        }
    }

    public record Join(
            @JsonProperty(required = true) String source,
            @JsonProperty(required = true) String alias,
            @JsonProperty(required = true) List<String> on) {

        public Join {
            on = list(on);
        }
    }

    public record ColumnSource(String field, String lookup, String ref) {

        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        static ColumnSource field(String field) {
            return new ColumnSource(field, null, null);
        }

        @JsonCreator(mode = JsonCreator.Mode.PROPERTIES)
        static ColumnSource lookup(@JsonProperty(value = "lookup", required = true) String lookup,
                @JsonProperty(value = "ref", required = true) String ref) {
            return new ColumnSource(null, lookup, ref);
        }
    }

    public enum SortDir { ASC, DESC }

    public record SortKey(
            @JsonProperty(required = true) String key,
            @JsonProperty(required = true) SortDir dir) {
    }

    public enum Visibility { SYSTEM, TEAM, USER }

    public record Access(Visibility visibility, List<String> roles, Integer minBoundaryLevel) {

        public Access {
            roles = list(roles);
        }

        Access or(Access defaults) {
            return new Access(visibility != null ? visibility : defaults.visibility,
                    roles != null ? roles : defaults.roles,
                    minBoundaryLevel != null ? minBoundaryLevel : defaults.minBoundaryLevel);
        }
    }

    public enum RowScope { FILE, SHEET }

    public record RowLimit(
            @JsonProperty(required = true) Integer rows,
            @JsonProperty(required = true) RowScope per) {
    }

    public record Output(
            List<String> formats,
            Map<String, RowLimit> rowLimits,
            Boolean zipParts,
            String fileNamePattern,
            String timezone,
            String locale) {

        public Output {
            formats = list(formats);
            rowLimits = map(rowLimits);
        }

        Output or(Output defaults) {
            return new Output(formats != null ? formats : defaults.formats,
                    rowLimits != null ? rowLimits : defaults.rowLimits,
                    zipParts != null ? zipParts : defaults.zipParts,
                    fileNamePattern != null ? fileNamePattern : defaults.fileNamePattern,
                    timezone != null ? timezone : defaults.timezone,
                    locale != null ? locale : defaults.locale);
        }
    }

    public record Schedule(List<String> types) {

        public Schedule {
            types = list(types);
        }

        Schedule or(Schedule defaults) {
            return types != null ? this : defaults;
        }
    }

    public record Delivery(List<String> channels) {

        public Delivery {
            channels = list(channels);
        }

        Delivery or(Delivery defaults) {
            return channels != null ? this : defaults;
        }
    }

    public enum Kind { BASE, PRESET }

    public record Template(
            @JsonProperty(required = true) String code,
            @JsonProperty(required = true) Kind kind,
            @JsonProperty("extends") String base,
            @JsonProperty(required = true) Boolean enabled,
            @JsonProperty(required = true) String titleCode,
            @JsonProperty(required = true) String descriptionCode,
            String categoryCode,
            List<String> tagCodes,
            List<String> campaignTypes,
            String dataset,
            List<FilterRef> filters,
            Map<String, Object> params,
            List<Sheet> sheets,
            Logic logic,
            Access access,
            Output output,
            Schedule schedule,
            Delivery delivery,
            List<AlertRule> alerts,
            List<InsightRule> insights) {

        public Template {
            tagCodes = list(tagCodes);
            campaignTypes = list(campaignTypes);
            filters = list(filters);
            params = map(params);
            sheets = list(sheets);
            alerts = list(alerts);
            insights = list(insights);
        }
    }

    public record FilterRef(
            String key,
            Boolean required,
            Boolean multiple,
            Boolean mustCoverAll,
            Object defaultValue,
            String role,
            String boundaryType,
            String minBoundaryType) {

        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        static FilterRef key(String key) {
            return new FilterRef(key, null, null, null, null, null, null, null);
        }

        @JsonCreator(mode = JsonCreator.Mode.PROPERTIES)
        static FilterRef of(@JsonProperty(value = "key", required = true) String key,
                @JsonProperty("required") Boolean required,
                @JsonProperty("multiple") Boolean multiple,
                @JsonProperty("mustCoverAll") Boolean mustCoverAll,
                @JsonProperty("default") Object defaultValue,
                @JsonProperty("role") String role,
                @JsonProperty("boundaryType") String boundaryType,
                @JsonProperty("minBoundaryType") String minBoundaryType) {
            return new FilterRef(key, required, multiple, mustCoverAll, defaultValue, role, boundaryType, minBoundaryType);
        }
    }

    public enum Layout { LIST, AGGREGATE, PIVOT }

    public enum PivotBy { CYCLE, CAMPAIGN_DAY }

    public record Sheet(
            @JsonProperty(required = true) String key,
            @JsonProperty(required = true) String nameCode,
            @JsonProperty(required = true) Layout layout,
            List<String> groupBy,
            PivotBy pivotBy,
            String splitBy,
            Map<String, Object> params,
            @JsonProperty(required = true) List<SheetColumn> columns,
            List<Measure> measures,
            List<SortKey> sort) {

        public Sheet {
            groupBy = groupBy == null ? List.of() : List.copyOf(groupBy);
            params = params == null ? Map.of() : map(params);
            columns = list(columns);
            measures = measures == null ? List.of() : List.copyOf(measures);
            sort = sort == null ? List.of() : List.copyOf(sort);
        }
    }

    public record SheetColumn(String key, Boolean visible) {

        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        static SheetColumn key(String key) {
            return new SheetColumn(key, null);
        }

        @JsonCreator(mode = JsonCreator.Mode.PROPERTIES)
        static SheetColumn of(@JsonProperty(value = "key", required = true) String key,
                @JsonProperty("visible") Boolean visible) {
            return new SheetColumn(key, visible);
        }
    }

    public enum MeasureOp { RATIO, SUM, DIFF, CHANGE }

    public record Measure(
            @JsonProperty(required = true) String key,
            @JsonProperty(required = true) MeasureOp op,
            @JsonProperty(required = true) List<Operand> of,
            BigDecimal scale) {

        public Measure {
            of = list(of);
        }
    }

    public record Operand(List<String> keys, BigDecimal number) {

        @JsonCreator(mode = JsonCreator.Mode.DELEGATING)
        static Operand of(Object value) {
            if (value instanceof String key) {
                return new Operand(List.of(key), null);
            }
            if (value instanceof Number number) {
                return new Operand(List.of(), new BigDecimal(number.toString()));
            }
            if (value instanceof List<?> keys && !keys.isEmpty() && keys.stream().allMatch(String.class::isInstance)) {
                return new Operand(keys.stream().map(String.class::cast).toList(), null);
            }
            throw new IllegalArgumentException("an operand must be a column key, a number or a list of column keys");
        }
    }

    public record Logic(@JsonProperty(required = true) String explainCode) {
    }

    public enum AlertOp {
        @JsonProperty("<") LT,
        @JsonProperty("<=") LE,
        @JsonProperty(">") GT,
        @JsonProperty(">=") GE,
        @JsonProperty("=") EQ
    }

    public record AlertRule(
            @JsonProperty(required = true) String measure,
            @JsonProperty(required = true) AlertOp op,
            @JsonProperty(required = true) BigDecimal value) {
    }

    public record InsightRule(
            @JsonProperty(required = true) String measure,
            @JsonProperty(required = true) List<String> rules) {

        public InsightRule {
            rules = list(rules);
        }
    }

    static <T> List<T> list(List<T> values) {
        return values == null ? null : List.copyOf(values);
    }

    static <K, V> Map<K, V> map(Map<K, V> values) {
        return values == null ? null : Collections.unmodifiableMap(new LinkedHashMap<>(values));
    }
}
