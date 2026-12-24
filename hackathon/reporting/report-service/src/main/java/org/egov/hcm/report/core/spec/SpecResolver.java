package org.egov.hcm.report.core.spec;

import org.egov.hcm.report.core.config.TemplateCatalog.ColumnType;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.egov.hcm.report.core.config.TemplateCatalog.Column;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnSource;
import org.egov.hcm.report.core.config.TemplateCatalog.Dataset;
import org.egov.hcm.report.core.config.TemplateCatalog.Filter;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterRef;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterType;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.Measure;
import org.egov.hcm.report.core.config.TemplateCatalog.MeasureOp;
import org.egov.hcm.report.core.config.TemplateCatalog.PivotBy;
import org.egov.hcm.report.core.config.TemplateCatalog.Sheet;
import org.egov.hcm.report.core.config.TemplateCatalog.SheetColumn;
import org.egov.hcm.report.core.config.TemplateCatalog.SortDir;
import org.egov.hcm.report.core.config.TemplateCatalog.SortKey;
import org.egov.hcm.report.core.config.TemplateCatalog.Store;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.config.TemplateCatalog.ValueOption;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.FilterValue;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.RowFilter;
import org.egov.hcm.report.model.RunnableSpec;
import org.egov.hcm.report.model.SheetSpec;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.store.SpecStore;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class SpecResolver {

    public static final String CAMPAIGN = "campaign";
    public static final String BOUNDARY = "boundary";
    private static final String ANY = "*";
    private static final String USER_TIMEZONE = "USER";
    private static final String DATE_FIELDS = "dataset_date_fields";
    private static final Pattern KEY = Pattern.compile("[a-z][a-z0-9_]{0,63}");
    private static final Pattern TEXT = Pattern.compile("[\\p{L}\\p{N}][\\p{L}\\p{N} _.:/()-]{0,127}");
    // Bounds of the store types the values are bound as: cycle UInt8, integer UInt32.
    private static final long MAX_CYCLE = 255;
    private static final long MAX_INTEGER = 4_294_967_295L;

    private record Request(String tenantId, String contextId, String specRef, String templateCode,
            Integer templateVersion, String dataset, List<String> boundaryCodes, Map<String, FilterValue> filters,
            List<SheetSpec> sheets, ReportFormat format, String locale, String timezone) {
    }

    private static final Set<ColumnType> NUMBERS = Set.of(ColumnType.INTEGER, ColumnType.DECIMAL, ColumnType.PERCENT);

    private final ConfigPort config;
    private final ScopeResolver scopes;
    private final ZoneId defaultZone;

    private final SpecStore stored;

    public SpecResolver(ConfigPort config, ScopeResolver scopes, String defaultTimezone) {
        this(config, scopes, defaultTimezone, null);
    }

    @Autowired
    public SpecResolver(ConfigPort config, ScopeResolver scopes,
            @Value("${report.query.default-timezone}") String defaultTimezone, SpecStore stored) {
        this.stored = stored;
        this.config = config;
        this.scopes = scopes;
        if (!ZoneId.getAvailableZoneIds().contains(defaultTimezone)) {
            throw new IllegalStateException("report.query.default-timezone is not an IANA timezone id");
        }
        this.defaultZone = ZoneId.of(defaultTimezone);
    }

    public ResolvedSpec resolve(ReportSpec spec, ResolvedScope scope) {
        return resolve(new Request(spec.getTenantId(), spec.getContextId(), spec.getSpecRef(), spec.getTemplateCode(),
                spec.getTemplateVersion(), spec.getDataset(), spec.getBoundaryCodes(), spec.getFilters(), spec.getSheets(),
                spec.getFormat(), spec.getLocale(), spec.getTimezone()), scope);
    }

    public ResolvedSpec resolve(RunnableSpec spec, ResolvedScope scope) {
        return resolve(new Request(spec.getTenantId(), spec.getContextId(), spec.getSpecRef(), spec.getTemplateCode(),
                spec.getTemplateVersion(), spec.getDataset(), spec.getBoundaryCodes(), spec.getFilters(), spec.getSheets(),
                spec.getFormat(), spec.getLocale(), spec.getTimezone()), scope);
    }

    private Request held(Request request, ResolvedScope scope) {
        ReportSpec spec = stored == null ? null : stored.find(request.specRef(), scope.tenantId(), scope.contextId(),
                UUID.fromString(scope.userUuid())).orElse(null);
        if (spec == null) {
            throw invalid("No spec is held under this specRef for you.", "specRef");
        }
        if (request.templateCode() != null || request.dataset() != null || request.sheets() != null && !request.sheets().isEmpty()) {
            throw invalid("Send specRef without templateCode, dataset or sheets.", "specRef");
        }
        Map<String, FilterValue> filters = new LinkedHashMap<>(spec.getFilters() == null ? Map.of() : spec.getFilters());
        if (request.filters() != null) {
            request.filters().forEach((key, value) -> {
                if (filters.containsKey(key) && !filters.get(key).equals(value)) {
                    throw invalid("A filter of the held spec cannot be changed.", "filters." + key);
                }
                filters.put(key, value);
            });
        }
        List<String> codes = spec.getBoundaryCodes();
        if (request.boundaryCodes() != null && !request.boundaryCodes().isEmpty()) {
            codes = request.boundaryCodes();
            if (spec.getBoundaryCodes() != null && !spec.getBoundaryCodes().isEmpty()) {
                scopes.narrow(scopes.narrow(scope, spec.getBoundaryCodes()), codes);
            }
        }
        return new Request(request.tenantId(), request.contextId(), null, spec.getTemplateCode(), spec.getTemplateVersion(),
                spec.getDataset(), codes, filters, spec.getSheets(),
                request.format() == null ? spec.getFormat() : request.format(),
                request.locale() == null ? spec.getLocale() : request.locale(),
                request.timezone() == null ? spec.getTimezone() : request.timezone());
    }

    private ResolvedSpec resolve(Request asked, ResolvedScope scope) {
        Request request = asked.specRef() == null ? asked : held(asked, scope);
        if (request.tenantId() != null && !request.tenantId().equals(scope.tenantId())) {
            throw new ReportException(ErrorCode.SCOPE_DENIED, "You have no reporting access.",
                    "The requested tenant is not the tenant of the user.", Map.of());
        }
        if (request.contextId() != null && !request.contextId().equals(scope.contextId())) {
            throw new ReportException(ErrorCode.OUT_OF_SCOPE, "The requested campaign is outside your assigned areas.",
                    "The spec names another campaign than the one your access was resolved for.",
                    Map.of("contextId", scope.contextId()));
        }
        ResolvedScope narrowed = scopes.narrow(scope, request.boundaryCodes());
        boolean narrowing = request.boundaryCodes() != null && !request.boundaryCodes().isEmpty();
        List<Template> allowed = usable(narrowed);
        Template template = null;
        String datasetKey;
        List<FilterRef> refs;
        Set<String> exposed = Set.of();
        if (request.templateCode() != null) {
            template = config.template(request.templateCode()).filter(Template::enabled)
                    .orElseThrow(() -> invalid("No enabled template has this code.", "templateCode"));
            if (!allowed.contains(template)) {
                throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Your role may not run this report.",
                        "The template is not allowed for your role at this boundary level.",
                        Map.of("templateCode", template.code()));
            }
            if (request.dataset() != null && !request.dataset().equals(template.dataset())) {
                throw invalid("dataset is not the dataset of the template.", "dataset");
            }
            datasetKey = template.dataset();
            refs = template.filters();
        } else if (request.dataset() != null) {
            datasetKey = request.dataset();
            if (config.dataset(datasetKey).filter(Dataset::available).isEmpty()) {
                throw invalid("No dataset with a source has this code.", "dataset");
            }
            List<Template> using = allowed.stream().filter(t -> datasetKey.equals(t.dataset())).toList();
            if (using.isEmpty()) {
                throw new ReportException(ErrorCode.FEATURE_NOT_ALLOWED, "Your role may not use this dataset.",
                        "No template allowed for your role reads this dataset.", Map.of("dataset", datasetKey));
            }
            if (request.sheets() == null || request.sheets().isEmpty()) {
                throw invalid("A spec with a dataset needs its sheets.", "sheets");
            }
            Map<String, FilterRef> union = new LinkedHashMap<>();
            using.forEach(t -> t.filters().forEach(ref -> union.putIfAbsent(ref.key(),
                    new FilterRef(ref.key(), null, ref.multiple(), null, null, null, null, null))));
            refs = List.copyOf(union.values());
            exposed = using.stream().flatMap(t -> t.sheets().stream()).flatMap(s -> s.columns().stream())
                    .map(SheetColumn::key).collect(Collectors.toSet());
        } else {
            throw invalid("Give a templateCode or a dataset.", "templateCode");
        }
        Dataset dataset = config.dataset(datasetKey).orElseThrow();
        if (!dataset.available() || dataset.store() != Store.CLICKHOUSE) {
            throw invalid("The dataset has no source in the analytics store.", "dataset");
        }
        if (template != null) {
            checkCampaignType(template, scope);
        }

        Map<String, FilterRef> refByKey = new LinkedHashMap<>();
        refs.forEach(ref -> refByKey.put(ref.key(), ref));
        checkBoundary(refByKey.get(BOUNDARY), narrowed, narrowing);

        Map<String, FilterSetting> filters = new LinkedHashMap<>();
        for (FilterRef ref : refs) {
            Filter filter = filter(ref.key());
            Object fallback = ref.defaultValue() != null ? ref.defaultValue() : filter.defaultValue();
            if (fallback != null && !isScopeFilter(ref.key(), filter)) {
                filters.put(ref.key(), fixed(ref.key(), fallback, refByKey, dataset));
            }
        }
        if (template != null) {
            template.params().forEach((key, value) -> filters.put(key, fixed(key, value, refByKey, dataset)));
        }
        campaignDays(template, refs, scope).ifPresent(range -> filters.putIfAbsent(range.key(), range));
        filters.putAll(requested(request.filters(), refByKey, filters, dataset));

        List<ResolvedSheet> sheets = template != null
                ? templateSheets(template, request.sheets(), dataset, filters, refByKey, narrowed, scope)
                : inlineSheets(request.sheets(), dataset, exposed, filters, refByKey, narrowed, scope);

        String timezone = request.timezone() != null ? request.timezone()
                : template != null ? template.output().timezone() : config.settings().defaults().output().timezone();
        ZoneId zone = request.timezone() == null && (timezone == null || USER_TIMEZONE.equals(timezone))
                ? defaultZone : zone(timezone);
        return new ResolvedSpec(template == null ? null : template.code(), request.templateVersion(), datasetKey, dataset,
                narrowed, narrowing ? narrowed.codes() : List.of(), zone, request.locale(), request.format(), filters,
                sheets, template == null ? null : template.logic().explainCode());
    }

    private Optional<FilterSetting> campaignDays(Template template, List<FilterRef> refs, ResolvedScope scope) {
        if (template == null || scope.campaign() == null
                || template.sheets().stream().noneMatch(sheet -> sheet.pivotBy() == PivotBy.CAMPAIGN_DAY)) {
            return Optional.empty();
        }
        LocalDate from = scope.campaign().startDate();
        LocalDate to = scope.campaign().endDate();
        if (from == null || to == null || from.isAfter(to)) {
            return Optional.empty();
        }
        return refs.stream().map(FilterRef::key).filter(key -> filter(key).type() == FilterType.DATE_RANGE).findFirst()
                .map(key -> new FilterSetting(key, FilterType.DATE_RANGE, List.of(), from, to, null, false));
    }

    private List<Template> usable(ResolvedScope narrowed) {
        return narrowed.role().allowed(config.templates()).stream()
                .filter(t -> atLevel(t, narrowed))
                .toList();
    }

    public static boolean atLevel(Template template, ResolvedScope scope) {
        return template.access().minBoundaryLevel() == null || scope.level() <= template.access().minBoundaryLevel();
    }

    public static boolean forCampaign(Template template, ResolvedScope scope) {
        String type = scope.campaign() == null ? null : scope.campaign().type();
        return type == null || template.campaignTypes().contains(ANY) || template.campaignTypes().contains(type);
    }

    private void checkCampaignType(Template template, ResolvedScope scope) {
        if (!forCampaign(template, scope)) {
            throw invalid("The template is not for this campaign type.", "templateCode");
        }
    }

    private void checkBoundary(FilterRef ref, ResolvedScope narrowed, boolean narrowing) {
        if (ref == null) {
            if (narrowing) {
                throw invalid("This report cannot be narrowed by boundary.", "boundaryCodes");
            }
            return;
        }
        if (!narrowing && Boolean.TRUE.equals(ref.required() != null ? ref.required() : filter(BOUNDARY).required())) {
            throw invalid("This report needs boundaryCodes.", "boundaryCodes");
        }
        if (narrowing && ref.boundaryType() != null && level(ref.boundaryType()) != narrowed.level()) {
            throw invalid("boundaryCodes must be of type " + ref.boundaryType() + ".", "boundaryCodes");
        }
        if (ref.minBoundaryType() != null && narrowed.level() < level(ref.minBoundaryType())) {
            throw invalid("boundaryCodes must be of type " + ref.minBoundaryType() + " or below.", "boundaryCodes");
        }
    }

    private Map<String, FilterSetting> requested(Map<String, FilterValue> requested, Map<String, FilterRef> refs,
            Map<String, FilterSetting> presets, Dataset dataset) {
        Map<String, FilterSetting> settings = new LinkedHashMap<>();
        if (requested == null) {
            return settings;
        }
        requested.forEach((key, value) -> {
            if (key == null || !KEY.matcher(key).matches()) {
                throw invalid("The spec names an unknown filter.", "filters");
            }
            // A stored or previewed spec carries the presets, so an unchanged one is not the user's choice.
            if (value != null && presets.containsKey(key) && unchanged(presets.get(key), value)) {
                return;
            }
            String field = "filters." + key;
            if (CAMPAIGN.equals(key) || BOUNDARY.equals(key)) {
                throw invalid("campaign and boundary come from contextId and boundaryCodes, not from filters.", field);
            }
            FilterRef ref = refs.get(key);
            if (ref == null || isScopeFilter(key, filter(key))) {
                throw invalid("The report has no such filter.", field);
            }
            if (value == null) {
                throw invalid("The filter has no value.", field);
            }
            settings.put(key, setting(key, ref, value, true, field, dataset));
        });
        return settings;
    }

    private static boolean unchanged(FilterSetting preset, FilterValue value) {
        if (preset.type() == FilterType.DATE_RANGE) {
            return value.getValues() == null && Objects.equals(value.getFrom(), preset.from())
                    && Objects.equals(value.getTo(), preset.to());
        }
        return value.getFrom() == null && value.getTo() == null && value.getValues() != null
                && value.getValues().stream().map(String::valueOf).toList()
                        .equals(preset.values().stream().map(String::valueOf).toList());
    }

    private FilterSetting fixed(String key, Object value, Map<String, FilterRef> refs, Dataset dataset) {
        FilterRef ref = refs.getOrDefault(key, new FilterRef(key, null, null, null, null, null, null, null));
        List<Object> values = value instanceof List<?> list ? new ArrayList<>(list) : List.of(value);
        return setting(key, ref, new FilterValue().values(values), false, "template." + key, dataset);
    }

    private FilterSetting setting(String key, FilterRef ref, FilterValue value, boolean explicit, String field,
            Dataset dataset) {
        Filter filter = filter(key);
        FilterType type = filter.type();
        if (type == FilterType.DATE_RANGE) {
            if (value.getValues() != null || value.getFrom() == null && value.getTo() == null) {
                throw invalid("A date range takes from, to or both.", field);
            }
            if (value.getFrom() != null && value.getTo() != null && value.getFrom().isAfter(value.getTo())) {
                throw invalid("from is after to.", field);
            }
            return new FilterSetting(key, type, List.of(), value.getFrom(), value.getTo(), null, explicit);
        }
        if (value.getFrom() != null || value.getTo() != null || value.getValues() == null || value.getValues().isEmpty()) {
            throw invalid("This filter takes values.", field);
        }
        Set<Object> values = new LinkedHashSet<>();
        for (Object item : value.getValues()) {
            values.add(item(filter, item, field, dataset));
        }
        boolean multiple = Boolean.TRUE.equals(ref.multiple() != null ? ref.multiple() : filter.multiple());
        if (!multiple && values.size() > 1) {
            throw invalid("This filter takes one value.", field);
        }
        return new FilterSetting(key, type, List.copyOf(values), null, null, null, explicit);
    }

    private Object item(Filter filter, Object item, String field, Dataset dataset) {
        FilterType type = filter.type();
        if (type == FilterType.CYCLE || type == FilterType.INTEGER) {
            if (!(item instanceof Integer || item instanceof Long)) {
                throw invalid("Values of this filter are whole numbers.", field);
            }
            long number = ((Number) item).longValue();
            long min = type == FilterType.CYCLE ? 1 : 0;
            long max = type == FilterType.CYCLE ? MAX_CYCLE : MAX_INTEGER;
            if (number < min || number > max) {
                throw invalid("A value of this filter is out of range.", field);
            }
            return number;
        }
        if (!(item instanceof String text)) {
            throw invalid("Values of this filter are text.", field);
        }
        boolean known;
        if (type == FilterType.BOUNDARY_LEVEL) {
            known = config.boundaryTypes().contains(text);
        } else if (filter.valueSet() != null) {
            known = config.valueSet(filter.valueSet()).orElse(List.of()).stream().map(ValueOption::value)
                    .anyMatch(text::equals);
        } else if (DATE_FIELDS.equals(filter.valuesFrom())) {
            known = dataset.dateFields().containsKey(text);
        } else {
            known = TEXT.matcher(text).matches();
        }
        if (!known) {
            throw invalid("A value of this filter is not allowed.", field);
        }
        return text;
    }

    private List<ResolvedSheet> templateSheets(Template template, List<SheetSpec> requested, Dataset dataset,
            Map<String, FilterSetting> filters, Map<String, FilterRef> refs, ResolvedScope narrowed, ResolvedScope scope) {
        Map<String, SheetSpec> overrides = new LinkedHashMap<>();
        Set<String> keys = new HashSet<>(template.sheets().stream().map(Sheet::key).toList());
        List<SheetSpec> sheetSpecs = requested == null ? List.of() : requested;
        for (int i = 0; i < sheetSpecs.size(); i++) {
            SheetSpec sheet = sheetSpecs.get(i);
            if (sheet == null || !keys.contains(sheet.getKey()) || overrides.putIfAbsent(sheet.getKey(), sheet) != null) {
                throw invalid("Sheet keys must be sheets of the template, each once.", "sheets[" + i + "].key");
            }
        }
        List<ResolvedSheet> sheets = new ArrayList<>();
        for (Sheet sheet : template.sheets()) {
            int index = overrides.containsKey(sheet.key()) ? sheetSpecs.indexOf(overrides.get(sheet.key())) : -1;
            List<String> available = sheet.columns().stream().map(SheetColumn::key).toList();
            sheets.add(sheet(sheet, overrides.get(sheet.key()), "sheets[" + index + "]", available, dataset, filters, refs,
                    narrowed, scope));
        }
        return sheets;
    }

    private List<ResolvedSheet> inlineSheets(List<SheetSpec> requested, Dataset dataset, Set<String> exposed,
            Map<String, FilterSetting> filters,
            Map<String, FilterRef> refs, ResolvedScope narrowed, ResolvedScope scope) {
        List<String> available = new ArrayList<>(dataset.boundaryColumns().keySet());
        available.addAll(dataset.columns().keySet());
        available.retainAll(exposed);
        Set<String> keys = new HashSet<>();
        List<ResolvedSheet> sheets = new ArrayList<>();
        for (int i = 0; i < requested.size(); i++) {
            SheetSpec spec = requested.get(i);
            String field = "sheets[" + i + "]";
            if (spec == null || spec.getKey() == null || !KEY.matcher(spec.getKey()).matches() || !keys.add(spec.getKey())) {
                throw invalid("Each sheet needs its own key of lowercase letters, digits and underscores.", field + ".key");
            }
            if (spec.getColumns() == null || spec.getColumns().isEmpty()) {
                throw invalid("A sheet of a dataset spec needs its columns.", field + ".columns");
            }
            Sheet sheet = new Sheet(spec.getKey(), dataset.labelCode(), Layout.LIST, null, null, null, null, List.of(),
                    null, null);
            sheets.add(sheet(sheet, spec, field, available, dataset, filters, refs, narrowed, scope));
        }
        return sheets;
    }

    private ResolvedSheet sheet(Sheet sheet, SheetSpec override, String field, List<String> available, Dataset dataset,
            Map<String, FilterSetting> specFilters, Map<String, FilterRef> refs, ResolvedScope narrowed,
            ResolvedScope scope) {
        List<String> keys = new ArrayList<>();
        if (override != null && override.getColumns() != null) {
            int j = 0;
            for (String key : override.getColumns()) {
                if (key == null || !KEY.matcher(key).matches() || !available.contains(key)) {
                    throw invalid("The sheet has no such column.", field + ".columns[" + j + "]");
                }
                keys.add(key);
                j++;
            }
        } else {
            sheet.columns().stream().filter(c -> !Boolean.FALSE.equals(c.visible())).map(SheetColumn::key).forEach(keys::add);
        }
        List<SpecColumn> columns = keys.stream().map(key -> column(key, sheet.measures(), dataset)).toList();
        if (columns.stream().anyMatch(c -> c.measure() != null && c.measure().op() == MeasureOp.CHANGE)
                && columns.stream().noneMatch(c -> c.source() != null && dataset.cycleField() != null
                        && dataset.cycleField().equals(c.source().field()))) {
            throw invalid("A change from the cycle before needs the cycle column on the sheet.", field + ".columns");
        }
        boolean personalAllowed = Boolean.TRUE.equals(scope.role().personalData());

        List<SortKey> sort;
        if (override != null && override.getSort() != null) {
            sort = new ArrayList<>();
            for (int j = 0; j < override.getSort().size(); j++) {
                var key = override.getSort().get(j);
                String at = field + ".sort[" + j + "]";
                SpecColumn column = key == null ? null : columns.stream().filter(c -> c.key().equals(key.getKey()))
                        .findFirst().orElse(null);
                if (column == null) {
                    throw invalid("Sort keys must be columns of the sheet.", at);
                }
                if (column.personal() && !personalAllowed) {
                    throw invalid("Your role may not sort by a personal-data column.", at);
                }
                sort.add(new SortKey(column.key(), SortDir.valueOf(key.getDir().getValue().toUpperCase())));
            }
        } else {
            List<SortKey> fallback = sheet.sort().isEmpty() ? dataset.defaultSort() : sheet.sort();
            sort = fallback.stream().filter(s -> keys.contains(s.key()))
                    .filter(s -> personalAllowed || columns.stream().noneMatch(c -> c.key().equals(s.key()) && c.personal()))
                    .toList();
        }

        String splitBy = override != null && override.getSplitBy() != null ? override.getSplitBy() : sheet.splitBy();
        if (splitBy != null && override != null && override.getSplitBy() != null) {
            SpecColumn column = columns.stream().filter(c -> c.key().equals(override.getSplitBy())).findFirst().orElse(null);
            if (column == null || column.measure() != null || column.personal() || column.repeatPer() != null && !column.boundary()
                    || !column.boundary() && (column.source() == null || column.source().field() == null)) {
                throw invalid("splitBy must be a selected column that is not personal data, a measure or repeated.",
                        field + ".splitBy");
            }
        } else if (splitBy != null && !keys.contains(splitBy) && available.contains(splitBy)) {
            splitBy = null;
        }

        RowFilter rowFilter = override == null ? null : override.getRowFilter();
        if (rowFilter != null) {
            SpecColumn column = columns.stream().filter(c -> c.key().equals(rowFilter.getColumn())).findFirst().orElse(null);
            if (sheet.layout() == Layout.PIVOT || column == null || column.personal() || column.repeatPer() != null
                    || !NUMBERS.contains(column.definition().type())) {
                throw invalid("rowFilter must name a selected number column that is not personal data or repeated.",
                        field + ".rowFilter");
            }
        }

        Map<String, FilterSetting> filters = new LinkedHashMap<>(specFilters);
        sheet.params().forEach((key, value) -> filters.put(key, fixed(key, value, refs, dataset)));
        for (FilterRef ref : refs.values()) {
            Filter filter = filter(ref.key());
            boolean required = Boolean.TRUE.equals(ref.required() != null ? ref.required() : filter.required());
            if (required && !isScopeFilter(ref.key(), filter) && !filters.containsKey(ref.key())) {
                throw invalid("This report needs the filter " + ref.key() + ".", "filters." + ref.key());
            }
        }
        Map<String, FilterSetting> bound = new LinkedHashMap<>();
        filters.forEach((key, setting) -> {
            FilterSetting result = bind(setting, dataset);
            if (result != null) {
                bound.put(key, result);
            }
        });
        int level = boundaryLevel(sheet.layout(), bound, dataset, narrowed);
        String dateField = bound.values().stream().filter(f -> DATE_FIELDS.equals(filter(f.key()).valuesFrom()))
                .map(FilterSetting::first).findFirst()
                .orElse(dataset.dateFields().isEmpty() ? null : dataset.dateFields().keySet().iterator().next());
        return new ResolvedSheet(sheet.key(), sheet.nameCode(), sheet.layout(), columns,
                sheet.groupBy().stream().filter(keys::contains).toList(), sheet.pivotBy(), splitBy, sort, bound, level,
                dateField, rowFilter);
    }

    private SpecColumn column(String key, List<Measure> measures, Dataset dataset) {
        Column definition = config.column(key).orElseThrow(() -> invalid("The sheet has an unknown column.", "columns"));
        Measure measure = measures.stream().filter(m -> m.key().equals(key)).findFirst().orElse(null);
        return new SpecColumn(key, definition, measure == null ? dataset.columns().get(key) : null, measure,
                dataset.boundaryColumns().get(key));
    }

    private FilterSetting bind(FilterSetting setting, Dataset dataset) {
        Filter filter = filter(setting.key());
        switch (setting.type()) {
            case DATE_RANGE -> {
                if (dataset.dateFields().isEmpty() && dataset.builder() == null && setting.explicit()) {
                    throw invalid("This dataset has no date to filter on.", "filters." + setting.key());
                }
                return setting;
            }
            case CYCLE -> {
                if (dataset.cycleField() == null && dataset.builder() == null) {
                    if (setting.explicit()) {
                        throw invalid("This dataset has no cycle to filter on.", "filters." + setting.key());
                    }
                    return null;
                }
                return setting;
            }
            case BOUNDARY_LEVEL -> {
                return setting;
            }
            default -> {
                if (DATE_FIELDS.equals(filter.valuesFrom())) {
                    return setting;
                }
                String column = boundColumn(setting.key(), filter, dataset);
                if (column != null) {
                    return setting.boundTo(column);
                }
                if (dataset.builder() != null) {
                    return setting;
                }
                if (setting.explicit()) {
                    throw invalid("This filter cannot be applied to the dataset.", "filters." + setting.key());
                }
                return null;
            }
        }
    }

    private String boundColumn(String key, Filter filter, Dataset dataset) {
        ColumnSource own = dataset.columns().get(key);
        if (own != null && own.field() != null && !personal(key)) {
            return key;
        }
        List<String> matching = dataset.columns().entrySet().stream()
                .filter(e -> e.getValue() != null && e.getValue().field() != null && !personal(e.getKey()))
                .filter(e -> config.column(e.getKey()).map(c -> c.repeat() == null && (filter.valueSet() != null && filter.valueSet().equals(c.valueSet())
                        || filter.valuesFrom() != null && filter.valuesFrom().equals(c.valuesFrom()))).orElse(false))
                .map(Map.Entry::getKey)
                .toList();
        return matching.size() == 1 ? matching.getFirst() : null;
    }

    private boolean personal(String column) {
        return config.column(column).map(c -> c.personalData() != null).orElse(true);
    }

    private int boundaryLevel(Layout layout, Map<String, FilterSetting> filters, Dataset dataset, ResolvedScope narrowed) {
        List<String> fields = dataset.boundaryColumns().get(BOUNDARY);
        if (fields == null || fields.isEmpty()) {
            throw invalid("The dataset has no boundary columns.", "dataset");
        }
        int deepest = Math.min(config.boundaryTypes().size(), fields.size());
        int root = narrowed.level();
        if (root > deepest) {
            throw invalid("The dataset has no column for the boundary level of your scope.", "boundaryCodes");
        }
        FilterSetting chosen = filters.values().stream().filter(f -> f.type() == FilterType.BOUNDARY_LEVEL).findFirst()
                .orElse(null);
        int level = chosen != null ? level(chosen.first())
                : layout == Layout.AGGREGATE ? Math.min(root + 1, deepest) : deepest;
        if (level < root || level > deepest) {
            throw invalid("boundary_level must be between your scope level and the deepest level of the dataset.",
                    "filters." + (chosen == null ? "boundary_level" : chosen.key()));
        }
        return level;
    }

    private int level(String boundaryType) {
        return config.level(boundaryType).orElseThrow(() -> invalid("Unknown boundary type.", "boundaryType"));
    }

    private ZoneId zone(String id) {
        if (id == null || !ZoneId.getAvailableZoneIds().contains(id)) {
            throw invalid("timezone must be an IANA timezone id.", "timezone");
        }
        return ZoneId.of(id);
    }

    private Filter filter(String key) {
        return config.filter(key).orElseThrow(() -> new IllegalStateException("filter " + key + " is not in the library"));
    }

    private static boolean isScopeFilter(String key, Filter filter) {
        return CAMPAIGN.equals(key) || BOUNDARY.equals(key) || filter.type() == FilterType.CAMPAIGN
                || filter.type() == FilterType.BOUNDARY;
    }

    static ReportException invalid(String description, String field) {
        return ReportException.invalidSpec(description, Map.of("field", field));
    }
}
