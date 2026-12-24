package org.egov.hcm.report.core.spec;

import java.time.ZoneId;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.egov.hcm.report.core.config.TemplateCatalog.Dataset;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.model.FilterValue;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.model.SheetSpec;
import org.egov.hcm.report.model.SortKey;

public record ResolvedSpec(String templateCode, Integer templateVersion, String datasetKey, Dataset dataset,
        ResolvedScope scope, List<String> boundaryCodes, ZoneId timezone, String locale, ReportFormat format,
        Map<String, FilterSetting> filters, List<ResolvedSheet> sheets, String explainCode) {

    public ResolvedSpec {
        boundaryCodes = List.copyOf(boundaryCodes);
        filters = Collections.unmodifiableMap(new LinkedHashMap<>(filters));
        sheets = List.copyOf(sheets);
    }

    public Optional<ResolvedSheet> sheet(String key) {
        return sheets.stream().filter(s -> s.key().equals(key)).findFirst();
    }

    public ReportSpec toSpec() {
        ReportSpec spec = new ReportSpec().tenantId(scope.tenantId()).contextId(scope.contextId())
                .templateCode(templateCode).templateVersion(templateVersion).dataset(datasetKey)
                .format(format).locale(locale).timezone(timezone.getId());
        if (!boundaryCodes.isEmpty()) {
            spec.boundaryCodes(boundaryCodes);
        }
        Map<String, FilterValue> shown = new LinkedHashMap<>();
        filters.values().forEach(f -> shown.put(f.key(), f.from() != null || f.to() != null
                ? new FilterValue().from(f.from()).to(f.to())
                : new FilterValue().values(f.values())));
        if (!shown.isEmpty()) {
            spec.filters(shown);
        }
        spec.sheets(sheets.stream().map(sheet -> new SheetSpec(sheet.key())
                .columns(new LinkedHashSet<>(sheet.columns().stream().map(SpecColumn::key).toList()))
                .sort(sheet.sort().isEmpty() ? null : sheet.sort().stream()
                        .map(s -> new SortKey(s.key(), SortKey.DirEnum.fromValue(s.dir().name().toLowerCase()))).toList())
                .splitBy(sheet.splitBy()).rowFilter(sheet.rowFilter())).toList());
        return spec;
    }
}
