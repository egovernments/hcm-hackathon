package org.egov.hcm.report.core.spec;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.PivotBy;
import org.egov.hcm.report.core.config.TemplateCatalog.SortKey;
import org.egov.hcm.report.model.RowFilter;

public record ResolvedSheet(String key, String nameCode, Layout layout, List<SpecColumn> columns, List<String> groupBy,
        PivotBy pivotBy, String splitBy, List<SortKey> sort, Map<String, FilterSetting> filters, int boundaryLevel, String dateField, RowFilter rowFilter) {

    public ResolvedSheet {
        columns = List.copyOf(columns);
        groupBy = List.copyOf(groupBy);
        sort = List.copyOf(sort);
        filters = Collections.unmodifiableMap(new LinkedHashMap<>(filters));
    }

    public Optional<SpecColumn> column(String columnKey) {
        return columns.stream().filter(c -> c.key().equals(columnKey)).findFirst();
    }
}
