package org.egov.hcm.report.core.run;

import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.PersonalData;
import org.egov.hcm.report.core.query.OutputColumn;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.spec.ResolvedSheet;

final class Masking {

    private final boolean allowed;
    private final ResolvedSheet sheet;
    private final List<OutputColumn> columns;

    Masking(ResolvedScope scope, ResolvedSheet sheet, List<OutputColumn> columns) {
        this.allowed = Boolean.TRUE.equals(scope.role().personalData());
        this.sheet = sheet;
        this.columns = columns;
    }

    boolean mayHide(OutputColumn column) {
        return !allowed && column.personalData() != null;
    }

    boolean hides(OutputColumn column, Map<String, Object> row) {
        if (!mayHide(column)) {
            return false;
        }
        PersonalData rule = column.personalData();
        if (rule.always() || rule.when() == null) {
            return true;
        }
        // A total over the condition column says nothing about the rows behind it, so only a grouped or per-row condition counts.
        Object condition = columns.stream().filter(c -> c.code().equals(rule.when()))
                .filter(c -> c.hidden() || sheet.layout() == Layout.LIST || sheet.groupBy().contains(c.code()))
                .findFirst().map(c -> row.get(c.alias())).orElse(null);
        return condition == null || condition.toString().isBlank() || condition.toString().equalsIgnoreCase(rule.is());
    }
}
