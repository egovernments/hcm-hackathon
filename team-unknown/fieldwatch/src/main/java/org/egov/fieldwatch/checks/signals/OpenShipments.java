package org.egov.fieldwatch.checks.signals;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.checks.Areas;
import org.egov.fieldwatch.checks.Measure;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Signal;
import org.egov.fieldwatch.checks.SignalInfo;
import org.egov.fieldwatch.checks.SignalInput;
import org.egov.fieldwatch.checks.Subject;
import org.egov.fieldwatch.engine.StockSource;
import org.egov.fieldwatch.engine.StockSource.Given;
import org.egov.fieldwatch.engine.StockSource.Kind;
import org.egov.fieldwatch.engine.StockSource.Movement;
import org.egov.fieldwatch.engine.StockSource.Route;
import org.egov.fieldwatch.engine.StockSource.Shipment;
import org.springframework.stereotype.Component;

/**
 * Medicine or nets sent, but the receiver never confirmed in the app that they arrived. The sender's books show the stock as
 * gone and the receiver's never show it arriving: it may be lost on the way, or it arrived and nobody tapped accept.
 * <ul>
 * <li>Sent to a worker, or returned by a worker to a store: about the worker.</li>
 * <li>Sent from one store to another: about the area of the receiving project.</li>
 * </ul>
 * Dated the day the oldest shipment became overdue, so a shipment that stays open does not raise a new flag every day. It counts
 * shipments, not doses, so it works for every product: tablets, azithromycin bottles and bednets. The evidence says whether the
 * worker went on to accept or give out the same product, which suggests the stock arrived.
 */
@Component
@RequiredArgsConstructor
public class OpenShipments implements Signal {
    private static final String METRIC = "days_open";
    private static final SignalInfo INFO = SignalInfo.builder().code("open_shipments").subject(Subject.WORKER)
            .description("Shipments nobody confirmed. A shipment between stores is about the area, every other one about the worker")
            .metric(new SignalInfo.Metric(METRIC, "days", 1, 90))
            .metric(new SignalInfo.Metric("open_units", "packs or nets", 1, 1_000_000))
            .build();

    private final StockSource source;

    @Override
    public SignalInfo info() {
        return INFO;
    }

    @Override
    public Integer hoursAfterDay() {
        return 0;
    }

    @Override
    public List<Reading> read(SignalInput in) {
        return in.dayIsOver() ? readings(source.openShipments(), source.movements(), source.given(), in) : List.of();
    }

    static List<Reading> readings(List<Shipment> open, List<Movement> movements, List<Given> given, SignalInput in) {
        Map<String, List<Shipment>> bySubject = open.stream().filter(s -> !s.sentAt().plus(limit(s, in)).isAfter(in.dayEnd()))
                .collect(Collectors.groupingBy(s -> s.workerRef() != null ? "W" + s.workerRef() : "A" + s.areaPath(), LinkedHashMap::new,
                        Collectors.toList()));
        Map<String, List<Movement>> movedBy = movements.stream().collect(Collectors.groupingBy(Movement::workerRef));
        Map<String, List<Given>> givenBy = given.stream().collect(Collectors.groupingBy(Given::workerRef));

        List<Reading> readings = new ArrayList<>();
        for (List<Shipment> items : bySubject.values()) {
            Shipment oldest = items.stream().min(Comparator.comparing(Shipment::sentAt)).get();
            Duration age = Duration.between(oldest.sentAt(), in.dayEnd());
            long units = items.stream().mapToLong(Shipment::quantity).sum();
            Map<String, Object> evidence = new LinkedHashMap<>();
            evidence.put("open_to_worker", count(items, Route.TO_WORKER));
            evidence.put("open_returns", count(items, Route.RETURN_TO_STORE));
            evidence.put("open_between_stores", count(items, Route.BETWEEN_STORES));
            evidence.put("open_units", units);
            evidence.put("products", items.stream().map(Shipment::product).distinct().count());
            evidence.put("oldest_sent_at", oldest.sentAt().toString());
            evidence.put("days_open", days(age));
            String worker = oldest.workerRef();
            if (worker != null) {
                evidence.put("later_accepted_same_product", movedBy.getOrDefault(worker, List.of()).stream().anyMatch(m -> m.kind() == Kind.ISSUE
                        && m.product().equals(oldest.product()) && "ACCEPTED".equals(m.status()) && m.at().isAfter(oldest.sentAt())));
                evidence.put("gave_out_same_product_after", givenBy.getOrDefault(worker, List.of()).stream()
                        .anyMatch(g -> g.product().equals(oldest.product()) && g.lastAt().isAfter(oldest.sentAt())));
            }
            Instant overdue = oldest.sentAt().plus(limit(oldest, in));
            // Dated by the day at whose end it was already overdue: overdue exactly at midnight belongs to the day before.
            readings.add(Reading.builder().workerRef(worker).areaPath(oldest.areaPath()).day(LocalDate.ofInstant(overdue.minusNanos(1), in.zone()))
                    .at(overdue).evidence(evidence)
                    .metrics(Map.of(METRIC, Measure.of(exactDays(age), days(age)), "open_units", Measure.of(units))).build());
        }
        return readings;
    }

    @Override
    public Map<String, Object> compare(Hit hit, List<Hit> all) {
        String block = Areas.block(hit.reading().areaPath());
        List<BigDecimal> days = all.stream().filter(h -> Areas.block(h.reading().areaPath()).equals(block)).map(h -> h.measure().shown()).sorted().toList();
        return Map.of("block_flagged_median_days", days.get((days.size() - 1) / 2));
    }

    /** How long this kind of shipment may stay open. */
    private static Duration limit(Shipment s, SignalInput in) {
        BigDecimal days = in.limit(METRIC, s.workerRef() == null ? Subject.AREA : Subject.WORKER);
        return Duration.ofMinutes(days.multiply(BigDecimal.valueOf(1440)).longValue());
    }

    private static long count(List<Shipment> items, Route route) {
        return items.stream().filter(s -> s.route() == route).count();
    }

    private static BigDecimal exactDays(Duration d) {
        return BigDecimal.valueOf(d.toMillis()).divide(BigDecimal.valueOf(86_400_000), 9, RoundingMode.HALF_UP);
    }

    private static BigDecimal days(Duration d) {
        return BigDecimal.valueOf(d.toMinutes()).divide(BigDecimal.valueOf(1440), 1, RoundingMode.HALF_UP);
    }
}
