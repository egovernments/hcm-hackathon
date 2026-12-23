package org.egov.hcm.report.core.query;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterType;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.PivotBy;
import org.egov.hcm.report.core.query.QueryBuilder.Dimension;
import org.egov.hcm.report.core.query.QueryBuilder.Slice;
import org.egov.hcm.report.core.spec.FilterSetting;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.springframework.stereotype.Component;

@Component
public class ReportQueries {

    private final QueryBuilder builder;
    private final AnalyticsStorePort store;

    public ReportQueries(QueryBuilder builder, AnalyticsStorePort store) {
        this.builder = builder;
        this.store = store;
    }

    public List<Slice> slices(ResolvedSpec spec, ResolvedSheet sheet) {
        List<Object> pivot = List.of();
        if (sheet.layout() == Layout.PIVOT) {
            List<Object> chosen = sheet.pivotBy() == PivotBy.CYCLE ? sheet.filters().values().stream()
                    .filter(f -> f.type() == FilterType.CYCLE).map(FilterSetting::values).findFirst().orElse(List.of())
                    : List.of();
            pivot = chosen.isEmpty() ? values(spec, builder.values(spec, sheet, Dimension.PIVOT)) : chosen;
        }
        if (sheet.splitBy() == null) {
            return List.of(new Slice(null, pivot));
        }
        List<Object> pivotValues = pivot;
        return values(spec, builder.values(spec, sheet, Dimension.SPLIT)).stream()
                .map(value -> new Slice(value.toString(), pivotValues)).toList();
    }

    private List<Object> values(ResolvedSpec spec, Query query) {
        List<Map<String, Object>> rows = store.list(spec.scope(), query.sql(), query.params());
        if (rows.size() > builder.maxSlices()) {
            throw ReportException.invalidSpec("The sheet would be split into too many parts.", Map.of());
        }
        return rows.stream().map(row -> row.get("v")).filter(Objects::nonNull).toList();
    }
}
