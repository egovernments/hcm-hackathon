package org.egov.fieldwatch.checks.signals;

import java.math.BigDecimal;
import java.math.MathContext;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.checks.Measure;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Signal;
import org.egov.fieldwatch.checks.SignalInfo;
import org.egov.fieldwatch.checks.SignalInput;
import org.egov.fieldwatch.checks.Subject;
import org.egov.fieldwatch.engine.WarehouseSource;
import org.egov.fieldwatch.engine.WarehouseSource.Count;
import org.springframework.stereotype.Component;

/**
 * Stock counted by hand in a warehouse, against what the records say should be there. One reading per product. About the area, not
 * a worker. Uses the last count of the day, so a recount can clear it.
 */
@Component
@RequiredArgsConstructor
public class StoreCounts implements Signal {
    private static final SignalInfo INFO = SignalInfo.builder().code("store_counts").subject(Subject.AREA)
            .description("How far a warehouse's count is from its records, for each product")
            .metric(new SignalInfo.Metric("difference_packs", "packs", 0, 100_000))
            .metric(new SignalInfo.Metric("difference_pct", "% of the packs in the records", 0, 100))
            .build();
    /** When the records say nothing should be there, any difference is more than every share. */
    private static final BigDecimal MORE_THAN_ALL = BigDecimal.valueOf(1000);

    private final WarehouseSource source;

    @Override
    public SignalInfo info() {
        return INFO;
    }

    @Override
    public List<Reading> read(SignalInput in) {
        return in.dayIsOver() ? readings(source.counts(), in) : List.of();
    }

    static List<Reading> readings(List<Count> counts, SignalInput in) {
        return counts.stream().sorted(Comparator.comparing(Count::areaPath).thenComparing(Count::product)).map(c -> {
            long difference = Math.abs(c.counted() - c.expected());
            BigDecimal share = c.expected() <= 0 ? MORE_THAN_ALL
                    : BigDecimal.valueOf(100 * difference).divide(BigDecimal.valueOf(c.expected()), MathContext.DECIMAL64);
            Map<String, Object> evidence = new HashMap<>();
            evidence.put("packs_in_the_records", c.expected());
            evidence.put("packs_counted", c.counted());
            evidence.put("fewer_than_recorded", c.counted() < c.expected());
            evidence.put("records_below_zero", c.expected() < 0);
            evidence.put("counts_that_day", (int) counts.stream().filter(o -> o.areaPath().equals(c.areaPath())).count());
            return Reading.builder().areaPath(c.areaPath()).day(in.day()).at(c.countedAt()).evidence(evidence)
                    .metrics(Map.of("difference_packs", Measure.of(difference), "difference_pct", Measure.of(share))).build();
        }).toList();
    }

    @Override
    public Map<String, Object> compare(Hit hit, List<Hit> all) {
        return Map.of("counts_that_differ", hit.readings());
    }
}
