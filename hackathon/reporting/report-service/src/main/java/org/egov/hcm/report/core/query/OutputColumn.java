package org.egov.hcm.report.core.query;

import org.egov.hcm.report.core.config.TemplateCatalog.ColumnType;
import org.egov.hcm.report.core.config.TemplateCatalog.PersonalData;

public record OutputColumn(String alias, String code, String labelCode, ColumnType type, String format,
        String repeatValue, PersonalData personalData, boolean hidden) {
}
