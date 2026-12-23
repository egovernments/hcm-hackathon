package org.egov.hcm.report.core.spec;

import java.util.List;
import org.egov.hcm.report.core.config.TemplateCatalog.Column;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnSource;
import org.egov.hcm.report.core.config.TemplateCatalog.Measure;
import org.egov.hcm.report.core.config.TemplateCatalog.RepeatPer;

public record SpecColumn(String key, Column definition, ColumnSource source, Measure measure, List<String> boundaryFields) {

    public SpecColumn {
        boundaryFields = boundaryFields == null ? null : List.copyOf(boundaryFields);
    }

    public RepeatPer repeatPer() {
        return definition.repeat() == null ? null : definition.repeat().per();
    }

    public boolean boundary() {
        return repeatPer() == RepeatPer.BOUNDARY_LEVEL;
    }

    public boolean personal() {
        return definition.personalData() != null
                && (definition.personalData().always() || definition.personalData().when() != null)
                || source != null && source.lookup() != null;
    }
}
