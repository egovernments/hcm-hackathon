package org.egov.hcm.report.core.insight;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import org.egov.hcm.report.core.query.OutputColumn;
import org.egov.hcm.report.core.query.Query;
import org.egov.hcm.report.core.query.QueryBuilder;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.springframework.stereotype.Component;

@Component
public class FigureReader {

    public record Row(List<String> path, Map<String, Object> values) {

        public BigDecimal number(String key) {
            Object value = values.get(key);
            return value instanceof Number n && Double.isFinite(n.doubleValue()) ? new BigDecimal(value.toString()) : null;
        }

        public double amount(String key) {
            BigDecimal value = number(key);
            return value == null ? 0 : value.doubleValue();
        }

        public String text(String key) {
            Object value = values.get(key);
            return value == null ? "" : value.toString();
        }
    }

    private final SpecResolver specs;
    private final QueryBuilder builder;
    private final AnalyticsStorePort store;

    public FigureReader(SpecResolver specs, QueryBuilder builder, AnalyticsStorePort store) {
        this.specs = specs;
        this.builder = builder;
        this.store = store;
    }

    public List<Row> read(ReportSpec spec, ResolvedScope scope) {
        ResolvedSpec resolved = specs.resolve(spec, scope);
        return read(resolved, resolved.sheets().getFirst());
    }

    public List<Row> read(ResolvedSpec resolved, ResolvedSheet sheet) {
        List<Row> rows = new ArrayList<>();
        each(resolved, sheet, rows::add);
        return rows;
    }

    public void each(ResolvedSpec resolved, ResolvedSheet sheet, Consumer<Row> found) {
        Query query = builder.rows(resolved, sheet, null);
        store.stream(resolved.scope(), query.sql(), query.params(), raw -> {
            List<String> path = new ArrayList<>();
            Map<String, Object> values = new HashMap<>();
            for (OutputColumn column : query.columns()) {
                Object value = raw.get(column.alias());
                if (SpecResolver.BOUNDARY.equals(column.code())) {
                    path.add(value == null ? "" : value.toString());
                } else if (column.personalData() == null) {
                    values.put(column.code(), value);
                }
            }
            found.accept(new Row(List.copyOf(path), values));
            return true;
        });
    }
}
