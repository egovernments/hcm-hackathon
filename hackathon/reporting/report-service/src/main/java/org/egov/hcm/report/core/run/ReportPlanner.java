package org.egov.hcm.report.core.run;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.egov.hcm.report.core.config.TemplateCatalog.Output;
import org.egov.hcm.report.core.config.TemplateCatalog.RowLimit;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.export.OutputPlanner;
import org.egov.hcm.report.core.export.OutputPlanner.SheetEstimate;
import org.egov.hcm.report.core.query.OutputColumn;
import org.egov.hcm.report.core.query.Query;
import org.egov.hcm.report.core.query.QueryBuilder;
import org.egov.hcm.report.core.query.QueryBuilder.Slice;
import org.egov.hcm.report.core.query.ReportQueries;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeService;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.FilePlan;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.RunnableSpec;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.egov.hcm.report.port.ConfigPort;
import org.springframework.stereotype.Component;

@Component
public class ReportPlanner {

    public record SheetPlan(ResolvedSheet sheet, List<OutputColumn> columns, long rows) {
    }

    public record Plan(ResolvedSpec spec, List<SheetPlan> sheets, long rows, FilePlan files, long warnRows, long formatLimit,
            boolean overFormatLimit) {

        public boolean large() {
            return rows > warnRows;
        }
    }

    private final ScopeService scopes;
    private final SpecResolver specs;
    private final ReportQueries queries;
    private final QueryBuilder builder;
    private final AnalyticsStorePort store;
    private final OutputPlanner outputs;
    private final ConfigPort config;

    public ReportPlanner(ScopeService scopes, SpecResolver specs, ReportQueries queries, QueryBuilder builder,
            AnalyticsStorePort store, OutputPlanner outputs, ConfigPort config) {
        this.scopes = scopes;
        this.specs = specs;
        this.queries = queries;
        this.builder = builder;
        this.store = store;
        this.outputs = outputs;
        this.config = config;
    }

    public Plan plan(Identity identity, RunnableSpec request) {
        ResolvedScope scope = scopes.resolve(identity, request.getContextId(), request.getBoundaryCodes(),
                ObjectTypeEnum.REPORT_RUN, null);
        ResolvedSpec spec = specs.resolve(request, scope);
        Output output = output(spec);
        RowLimit limit = limit(spec);
        List<SheetPlan> sheets = new ArrayList<>();
        List<SheetEstimate> estimates = new ArrayList<>();
        for (ResolvedSheet sheet : spec.sheets()) {
            List<Slice> slices = slices(spec, sheet);
            List<OutputColumn> columns = builder.rows(spec, sheet, slices.getFirst(), null).columns();
            Query count = builder.count(spec, sheet);
            long rows = ((Number) store.list(spec.scope(), count.sql(), count.params()).getFirst().get("n")).longValue();
            sheets.add(new SheetPlan(sheet, columns, rows));
            int shown = Math.toIntExact(columns.stream().filter(c -> !c.hidden()).count());
            slices.forEach(slice -> estimates.add(new SheetEstimate(Math.ceilDiv(rows, slices.size()), shown)));
        }
        long total = sheets.stream().mapToLong(SheetPlan::rows).sum();
        Long ceiling = config.limits().hardMaxRows();
        if (ceiling != null && total > ceiling) {
            throw new ReportException(ErrorCode.HARD_LIMIT_EXCEEDED, "The report is above the maximum size.",
                    "Narrow the filters or aggregate one boundary level up.", Map.of("limit", ceiling.toString()));
        }
        return new Plan(spec, List.copyOf(sheets), total,
                outputs.plan(spec.format().getValue(), estimates, limit, Boolean.TRUE.equals(output.zipParts())),
                config.limits().warnRows(), limit.rows(),
                spec.format() == ReportFormat.PDF && sheets.stream().anyMatch(s -> s.rows() > limit.rows()));
    }

    List<Slice> slices(ResolvedSpec spec, ResolvedSheet sheet) {
        List<Slice> slices = queries.slices(spec, sheet);
        return slices.isEmpty() ? List.of(Slice.WHOLE) : slices;
    }

    Output output(ResolvedSpec spec) {
        return Optional.ofNullable(spec.templateCode()).flatMap(config::template).map(Template::output)
                .orElseGet(() -> config.settings().defaults().output());
    }

    RowLimit limit(ResolvedSpec spec) {
        Output output = output(spec);
        String format = spec.format() == null ? null : spec.format().getValue();
        RowLimit limit = format == null || !output.formats().contains(format) ? null : output.rowLimits().get(format);
        if (limit == null) {
            throw ReportException.invalidSpec("The report is not offered in this format.", Map.of("field", "format"));
        }
        return limit;
    }
}
