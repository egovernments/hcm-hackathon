package org.egov.hcm.report.core.config;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.hcm.report.core.config.TemplateCatalog.Access;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnSource;
import org.egov.hcm.report.core.config.TemplateCatalog.Dataset;
import org.egov.hcm.report.core.config.TemplateCatalog.Defaults;
import org.egov.hcm.report.core.config.TemplateCatalog.Filter;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterRef;
import org.egov.hcm.report.core.config.TemplateCatalog.Kind;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.Measure;
import org.egov.hcm.report.core.config.TemplateCatalog.Operand;
import org.egov.hcm.report.core.config.TemplateCatalog.RowRule;
import org.egov.hcm.report.core.config.TemplateCatalog.Sheet;
import org.egov.hcm.report.core.config.TemplateCatalog.SheetColumn;
import org.egov.hcm.report.core.config.TemplateCatalog.SortKey;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.config.TemplateCatalog.ValueOption;

public final class TemplateResolver {

    private static final String VERSION = "2.0";
    private static final String ANY = "*";
    private static final String NAME = "[a-z_][a-z0-9_]*";
    private static final String COLUMN = "(?:[a-z][a-z0-9_]*\\.)?" + NAME;
    private static final Pattern TABLE = Pattern.compile(NAME + "\\." + NAME);
    private static final Pattern ALIAS = Pattern.compile("[a-z][a-z0-9_]*");
    private static final Pattern COLUMN_REF = Pattern.compile(COLUMN);
    private static final Pattern LOOKUP = Pattern.compile("[a-z][a-z0-9_]*\\.[a-z][A-Za-z0-9]*");
    // Column sources go into SQL as written, so only these expression forms are accepted besides a plain column.
    private static final List<Pattern> COLUMN_EXPRESSIONS = List.of(
            COLUMN_REF,
            Pattern.compile("has\\(" + COLUMN + ", '[A-Z][A-Z0-9_]*'\\)"),
            Pattern.compile("sum\\(" + COLUMN + "\\)"),
            Pattern.compile("concat\\(toString\\(" + COLUMN + "\\), ',', toString\\(" + COLUMN + "\\)\\)"));

    private TemplateResolver() {
    }

    public static Map<String, Template> resolve(TemplateCatalog catalog) {
        List<String> errors = new ArrayList<>();
        if (!VERSION.equals(catalog.version())) {
            errors.add("version must be " + VERSION);
        }
        checkLibraries(catalog, errors);

        Map<String, Template> bases = new LinkedHashMap<>();
        Set<String> codes = new HashSet<>();
        for (Template template : catalog.templates()) {
            if (!codes.add(template.code())) {
                errors.add("template " + template.code() + ": duplicate code");
            } else if (template.kind() == Kind.BASE) {
                bases.put(template.code(), template);
            }
        }

        Map<String, Template> resolved = new LinkedHashMap<>();
        for (Template template : catalog.templates()) {
            if (resolved.containsKey(template.code())) {
                continue;
            }
            Template full = inheritOrCheckBase(template, bases, codes, errors);
            if (full != null) {
                full = withDefaults(full, catalog.config().defaults());
                checkTemplate(full, catalog, errors);
                resolved.put(full.code(), full);
            }
        }
        if (!errors.isEmpty()) {
            throw new IllegalStateException("templates are not valid: " + String.join("; ", errors));
        }
        return Collections.unmodifiableMap(resolved);
    }

    private static Template inheritOrCheckBase(Template template, Map<String, Template> bases, Set<String> codes,
            List<String> errors) {
        String where = "template " + template.code();
        if (template.kind() == Kind.PRESET) {
            Template base = bases.get(template.base());
            if (base == null) {
                errors.add(where + (codes.contains(template.base())
                        ? ": extends " + template.base() + ", which is not a base"
                        : ": extends unknown base " + template.base()));
                return null;
            }
            return inherit(template, base);
        }
        if (template.base() != null) {
            errors.add(where + ": a base cannot extend another template");
        }
        List<String> missing = new ArrayList<>();
        if (template.categoryCode() == null) missing.add("categoryCode");
        if (template.campaignTypes() == null) missing.add("campaignTypes");
        if (template.dataset() == null) missing.add("dataset");
        if (template.filters() == null) missing.add("filters");
        if (template.sheets() == null) missing.add("sheets");
        if (template.logic() == null) missing.add("logic");
        if (!missing.isEmpty()) {
            errors.add(where + ": a base needs " + String.join(", ", missing));
            return null;
        }
        return template;
    }

    private static Template inherit(Template preset, Template base) {
        return new Template(preset.code(), preset.kind(), preset.base(), preset.enabled(),
                preset.titleCode(), preset.descriptionCode(),
                or(preset.categoryCode(), base.categoryCode()),
                or(preset.tagCodes(), base.tagCodes()),
                or(preset.campaignTypes(), base.campaignTypes()),
                or(preset.dataset(), base.dataset()),
                or(preset.filters(), base.filters()),
                or(preset.params(), base.params()),
                or(preset.sheets(), base.sheets()),
                or(preset.logic(), base.logic()),
                fill(preset.access(), base.access()),
                or(preset.output(), base.output()),
                or(preset.schedule(), base.schedule()),
                or(preset.delivery(), base.delivery()),
                or(preset.alerts(), base.alerts()),
                or(preset.insights(), base.insights()));
    }

    private static Template withDefaults(Template t, Defaults defaults) {
        return new Template(t.code(), t.kind(), t.base(), t.enabled(), t.titleCode(), t.descriptionCode(),
                t.categoryCode(), or(t.tagCodes(), List.of()), t.campaignTypes(), t.dataset(), t.filters(),
                or(t.params(), Map.of()), t.sheets(), t.logic(),
                fill(t.access(), defaults.access()),
                t.output() == null ? defaults.output() : t.output().or(defaults.output()),
                t.schedule() == null ? defaults.schedule() : t.schedule().or(defaults.schedule()),
                t.delivery() == null ? defaults.delivery() : t.delivery().or(defaults.delivery()),
                or(t.alerts(), List.of()), or(t.insights(), List.of()));
    }

    private static Access fill(Access own, Access fallback) {
        if (own == null || fallback == null) {
            return or(own, fallback);
        }
        return own.or(fallback);
    }

    private static void checkLibraries(TemplateCatalog catalog, List<String> errors) {
        catalog.filters().forEach((key, filter) -> {
            if (filter.valueSet() != null && !catalog.valueSets().containsKey(filter.valueSet())) {
                errors.add("filter " + key + ": unknown valueSet " + filter.valueSet());
            }
        });
        catalog.columns().forEach((key, column) -> {
            if (column.valueSet() != null && !catalog.valueSets().containsKey(column.valueSet())) {
                errors.add("column " + key + ": unknown valueSet " + column.valueSet());
            }
            if (column.personalData() != null && column.personalData().when() != null
                    && !catalog.columns().containsKey(column.personalData().when())) {
                errors.add("column " + key + ": personalData depends on unknown column " + column.personalData().when());
            }
        });
        catalog.datasets().forEach((name, dataset) -> checkDataset("dataset " + name, dataset, catalog, errors));
        checkAccess("config.defaults", catalog.config().defaults().access(), errors);
    }

    private static void checkDataset(String where, Dataset dataset, TemplateCatalog catalog, List<String> errors) {
        if (dataset.tenantColumn() == null || dataset.campaignColumn() == null) {
            errors.add(where + ": tenantColumn and campaignColumn are required");
        }
        shape(where, "source", dataset.source(), TABLE, errors);
        shape(where, "builder", dataset.builder(), ALIAS, errors);
        shape(where, "alias", dataset.alias(), ALIAS, errors);
        shape(where, "tenantColumn", dataset.tenantColumn(), COLUMN_REF, errors);
        shape(where, "campaignColumn", dataset.campaignColumn(), COLUMN_REF, errors);
        shape(where, "rootColumn", dataset.rootColumn(), COLUMN_REF, errors);
        shape(where, "projectColumn", dataset.projectColumn(), COLUMN_REF, errors);
        shape(where, "cycleField", dataset.cycleField(), COLUMN_REF, errors);
        dataset.dateFields().forEach((key, field) -> shape(where, "dateFields." + key, field, COLUMN_REF, errors));
        dataset.boundaryColumns().forEach((key, fields) -> {
            for (int i = 0; fields != null && i < fields.size(); i++) {
                shape(where, "boundaryColumns." + key + "[" + i + "]", fields.get(i), COLUMN_REF, errors);
            }
        });
        if (dataset.join() != null) {
            shape(where, "join.source", dataset.join().source(), TABLE, errors);
            shape(where, "join.alias", dataset.join().alias(), ALIAS, errors);
            for (int i = 0; i < dataset.join().on().size(); i++) {
                shape(where, "join.on[" + i + "]", dataset.join().on().get(i), ALIAS, errors);
            }
            if (dataset.tenantColumn() != null && !dataset.join().on()
                    .contains(dataset.tenantColumn().substring(dataset.tenantColumn().lastIndexOf('.') + 1))) {
                errors.add(where + ": join does not include the tenant column");
            }
        }
        dataset.columns().forEach((key, source) -> {
            if (source != null) {
                checkColumnSource(where + ": columns." + key, source, errors);
            }
        });
        dataset.filterValues().forEach((key, rules) -> checkFilterValues(where + ": filterValues." + key, key, rules, dataset, catalog, errors));
        List<String> keys = new ArrayList<>(dataset.columns().keySet());
        keys.addAll(dataset.boundaryColumns().keySet());
        keys.addAll(dataset.defaultSort().stream().map(SortKey::key).toList());
        keys.stream().filter(key -> !catalog.columns().containsKey(key)).distinct()
                .forEach(key -> errors.add(where + ": unknown column " + key));
    }

    private static void checkFilterValues(String where, String key, Map<String, List<RowRule>> rules, Dataset dataset,
            TemplateCatalog catalog, List<String> errors) {
        Filter filter = catalog.filters().get(key);
        List<ValueOption> options = filter == null || filter.valueSet() == null ? List.of()
                : catalog.valueSets().getOrDefault(filter.valueSet(), List.of());
        if (!rules.keySet().equals(options.stream().map(ValueOption::value).collect(Collectors.toSet()))
                || rules.containsValue(List.of())) {
            errors.add(where + " does not cover the listed values of the filter");
        }
        rules.values().stream().flatMap(List::stream)
                .flatMap(rule -> Stream.concat(rule.when().keySet().stream(), rule.unless().keySet().stream())).distinct()
                .filter(column -> dataset.columns().get(column) == null || dataset.columns().get(column).field() == null)
                .forEach(column -> errors.add(where + ": column " + column + " is not in the dataset"));
    }

    private static void checkColumnSource(String where, ColumnSource source, List<String> errors) {
        if (source.field() != null) {
            if (COLUMN_EXPRESSIONS.stream().noneMatch(form -> form.matcher(source.field()).matches())) {
                errors.add(where + " is not a column or an allowed expression");
            }
        } else if (source.lookup() == null || !LOOKUP.matcher(source.lookup()).matches()
                || source.ref() == null || !COLUMN_REF.matcher(source.ref()).matches()) {
            errors.add(where + " is not a valid lookup");
        }
    }

    private static void shape(String where, String field, String value, Pattern pattern, List<String> errors) {
        if (value != null && !pattern.matcher(value).matches()) {
            errors.add(where + ": " + field + " is not a valid identifier");
        }
    }

    private static void checkAccess(String where, Access access, List<String> errors) {
        if (access != null && access.minBoundaryLevel() != null && access.minBoundaryLevel() < 1) {
            errors.add(where + ": access.minBoundaryLevel must be at least 1");
        }
    }

    private static void checkTemplate(Template t, TemplateCatalog catalog, List<String> errors) {
        String where = "template " + t.code();
        Dataset dataset = catalog.datasets().get(t.dataset());
        if (dataset == null) {
            errors.add(where + ": unknown dataset " + t.dataset());
            return;
        }
        if (t.enabled() && !dataset.available()) {
            errors.add(where + ": enabled but dataset " + t.dataset() + " has no source or builder");
        }
        checkAccess(where, t.access(), errors);

        Set<String> campaignTypes = catalog.campaignTypes().stream().map(TemplateCatalog.CampaignType::code)
                .collect(Collectors.toSet());
        for (String type : t.campaignTypes()) {
            if (!ANY.equals(type) && !campaignTypes.contains(type)) {
                errors.add(where + ": unknown campaign type " + type);
            }
        }

        Set<String> filterKeys = t.filters().stream().map(FilterRef::key).collect(Collectors.toSet());
        filterKeys.stream().filter(key -> !catalog.filters().containsKey(key)).sorted()
                .forEach(key -> errors.add(where + ": unknown filter " + key));
        t.params().keySet().stream().filter(key -> !filterKeys.contains(key)).sorted()
                .forEach(key -> errors.add(where + ": param " + key + " is not one of its filters"));

        Set<String> templateColumns = new HashSet<>();
        for (Sheet sheet : t.sheets()) {
            String at = where + " sheet " + sheet.key();
            List<String> columns = sheet.columns().stream().map(SheetColumn::key).toList();
            templateColumns.addAll(columns);
            Set<String> measures = sheet.measures().stream().map(Measure::key).collect(Collectors.toSet());
            for (String key : columns) {
                if (!catalog.columns().containsKey(key)) {
                    errors.add(at + ": unknown column " + key);
                } else if (!measures.contains(key) && !dataset.boundaryColumns().containsKey(key)
                        && !dataset.columns().containsKey(key)) {
                    errors.add(at + ": column " + key + " is not in dataset " + t.dataset());
                }
            }
            List<String> used = new ArrayList<>(sheet.groupBy());
            sheet.sort().stream().map(SortKey::key).forEach(used::add);
            used.addAll(measures);
            sheet.measures().stream().flatMap(m -> m.of().stream()).map(Operand::keys).forEach(used::addAll);
            used.stream().filter(key -> !columns.contains(key)).distinct().sorted()
                    .forEach(key -> errors.add(at + ": " + key + " is used but is not a column of the sheet"));
            if (sheet.splitBy() != null && !columns.contains(sheet.splitBy()) && !filterKeys.contains(sheet.splitBy())) {
                errors.add(at + ": splitBy " + sheet.splitBy() + " is neither a column nor a filter");
            }
            sheet.params().keySet().stream().filter(key -> !filterKeys.contains(key)).sorted()
                    .forEach(key -> errors.add(at + ": param " + key + " is not one of the template's filters"));
            if (sheet.layout() == Layout.PIVOT && sheet.pivotBy() == null) {
                errors.add(at + ": pivot layout needs pivotBy");
            }
        }
        t.alerts().forEach(rule -> {
            if (!templateColumns.contains(rule.measure())) {
                errors.add(where + ": alert on " + rule.measure() + ", not a column of the template");
            }
        });
        t.insights().forEach(rule -> {
            if (!templateColumns.contains(rule.measure())) {
                errors.add(where + ": insight on " + rule.measure() + ", not a column of the template");
            }
        });
        if (t.output().rowLimits() != null) {
            t.output().rowLimits().forEach((format, limit) -> {
                if (limit.rows() < 1) {
                    errors.add(where + ": row limit for " + format + " must be positive");
                }
            });
        }
    }

    private static <T> T or(T value, T fallback) {
        return value != null ? value : fallback;
    }
}
