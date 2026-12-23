package org.egov.hcm.report.core.spec;

import java.time.LocalDate;
import java.util.List;
import org.egov.hcm.report.core.config.TemplateCatalog.FilterType;

public record FilterSetting(String key, FilterType type, List<Object> values, LocalDate from, LocalDate to,
        String column, boolean explicit) {

    public FilterSetting {
        values = values == null ? List.of() : List.copyOf(values);
    }

    public FilterSetting boundTo(String datasetColumn) {
        return new FilterSetting(key, type, values, from, to, datasetColumn, explicit);
    }

    public String first() {
        return values.isEmpty() ? null : values.getFirst().toString();
    }
}
