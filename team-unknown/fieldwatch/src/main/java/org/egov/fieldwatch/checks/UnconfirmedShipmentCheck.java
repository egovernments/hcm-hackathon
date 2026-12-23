package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.StockSource;
import org.egov.fieldwatch.engine.StockSource.Given;
import org.egov.fieldwatch.engine.StockSource.Kind;
import org.egov.fieldwatch.engine.StockSource.Movement;
import org.egov.fieldwatch.engine.StockSource.Route;
import org.egov.fieldwatch.engine.StockSource.Shipment;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Medicine or nets sent, but the receiver never confirmed in the app that they arrived. The sender's books show the stock as
 * gone and the receiver's never show it arriving: it may be lost on the way, or it arrived and nobody tapped accept.
 * <ul>
 * <li>Sent to a worker, or returned by a worker to a store: one flag for the worker, after worker_days.</li>
 * <li>Sent from one store to another: one flag for the area of the receiving project, after store_days.</li>
 * </ul>
 * A flag is dated the day its oldest shipment became overdue, so a shipment that stays open does not raise a new flag every
 * day. It counts shipments, not doses, so it works for every product: tablets, azithromycin bottles and bednets. The flag says
 * whether the worker went on to accept or give out the same product, which suggests the stock arrived.
 */
@Component
public class UnconfirmedShipmentCheck implements Check {
    private final Supplier<List<Shipment>> shipments;
    private final Supplier<List<Movement>> movements;
    private final Supplier<List<Given>> given;
    private final Supplier<Instant> now;
    private final Supplier<LocalDate> day;

    @Autowired
    UnconfirmedShipmentCheck(StockSource stock, CampaignDay clock, FieldWatchProperties properties) {
        this(stock::openShipments, stock::movements, stock::given, clock::now, properties::day);
    }

    /** Where the open shipments, the worker's other stock records, the campaign time and day come from. Tests pass their own. */
    public UnconfirmedShipmentCheck(Supplier<List<Shipment>> shipments, Supplier<List<Movement>> movements, Supplier<List<Given>> given,
                                    Supplier<Instant> now, Supplier<LocalDate> day) {
        this.shipments = shipments;
        this.movements = movements;
        this.given = given;
        this.now = now;
        this.day = day;
    }

    @Override
    public String name() {
        return "unconfirmed_shipment";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        if (now.get().isBefore(day.get().plusDays(1).atStartOfDay(zone).toInstant())) return List.of();
        return evaluate(shipments.get(), movements.get(), given.get(), day.get(), rule, campaign, zone);
    }

    /** The whole check, with everything passed in, so it can be tested without a database or a clock. */
    static List<Finding> evaluate(List<Shipment> open, List<Movement> movements, List<Given> given, LocalDate day, Rule rule,
                                  String campaign, ZoneId zone) {
        Instant dayEnd = day.plusDays(1).atStartOfDay(zone).toInstant();
        Duration workerWait = Duration.ofDays(rule.intParam("worker_days")), storeWait = Duration.ofDays(rule.intParam("store_days"));
        int minUnits = rule.intParam("min_units");
        Map<String, List<Shipment>> bySubject = open.stream()
                .filter(s -> !s.sentAt().plus(s.route() == Route.BETWEEN_STORES ? storeWait : workerWait).isAfter(dayEnd))
                .collect(Collectors.groupingBy(s -> s.workerRef() != null ? "W" + s.workerRef() : "A" + s.areaPath(), LinkedHashMap::new,
                        Collectors.toList()));
        Map<String, List<Movement>> movedBy = movements.stream().collect(Collectors.groupingBy(Movement::workerRef));
        Map<String, List<Given>> givenBy = given.stream().collect(Collectors.groupingBy(Given::workerRef));

        List<Finding> findings = new ArrayList<>();
        Map<String, List<BigDecimal>> daysByBlock = new HashMap<>();
        for (List<Shipment> items : bySubject.values()) {
            if (items.stream().mapToLong(Shipment::quantity).sum() < minUnits) continue;
            Shipment oldest = items.stream().min(Comparator.comparing(Shipment::sentAt)).get();
            Duration wait = oldest.route() == Route.BETWEEN_STORES ? storeWait : workerWait;
            BigDecimal daysOpen = days(Duration.between(oldest.sentAt(), dayEnd));
            String worker = oldest.workerRef();
            Map<String, Object> evidence = new LinkedHashMap<>();
            evidence.put("open_to_worker", count(items, Route.TO_WORKER));
            evidence.put("open_returns", count(items, Route.RETURN_TO_STORE));
            evidence.put("open_between_stores", count(items, Route.BETWEEN_STORES));
            evidence.put("open_units", items.stream().mapToLong(Shipment::quantity).sum());
            evidence.put("products", items.stream().map(Shipment::product).distinct().count());
            evidence.put("oldest_sent_at", oldest.sentAt().toString());
            evidence.put("days_open", daysOpen);
            if (worker != null) {
                evidence.put("later_accepted_same_product", movedBy.getOrDefault(worker, List.of()).stream().anyMatch(m -> m.kind() == Kind.ISSUE
                        && m.product().equals(oldest.product()) && "ACCEPTED".equals(m.status()) && m.at().isAfter(oldest.sentAt())));
                evidence.put("gave_out_same_product_after", givenBy.getOrDefault(worker, List.of()).stream()
                        .anyMatch(g -> g.product().equals(oldest.product()) && g.lastAt().isAfter(oldest.sentAt())));
            }
            Instant overdue = oldest.sentAt().plus(wait);
            daysByBlock.computeIfAbsent(LateSyncCheck.block(oldest.areaPath()), b -> new ArrayList<>()).add(daysOpen);
            // Dated by the day at whose end it was already overdue: overdue exactly at midnight belongs to the day before.
            findings.add(new Finding(rule, campaign, worker, oldest.areaPath(), LocalDate.ofInstant(overdue.minusNanos(1), zone), daysOpen,
                    BigDecimal.valueOf(wait.toDays()), overdue, evidence));
        }
        findings.forEach(f -> {
            List<BigDecimal> days = daysByBlock.get(LateSyncCheck.block(f.areaPath())).stream().sorted().toList();
            f.evidence().put("block_flagged_median_days", days.get((days.size() - 1) / 2));
        });
        return findings;
    }

    private static long count(List<Shipment> items, Route route) {
        return items.stream().filter(s -> s.route() == route).count();
    }

    private static BigDecimal days(Duration d) {
        return BigDecimal.valueOf(d.toMinutes()).divide(BigDecimal.valueOf(1440), 1, RoundingMode.HALF_UP);
    }
}
