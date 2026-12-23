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
import java.util.Objects;
import java.util.Optional;
import java.util.TreeMap;
import java.util.function.Predicate;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.StockSource;
import org.egov.fieldwatch.engine.StockSource.Given;
import org.egov.fieldwatch.engine.StockSource.Kind;
import org.egov.fieldwatch.engine.StockSource.Movement;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Stock a worker received that does not match what they gave out and returned. Every pack should end up given to a child or
 * returned to the warehouse. Counted per worker and product, from the start of the campaign to the end of the day.
 * Two rules use this check, chosen by the "mode" parameter:
 * <ul>
 * <li>gave_out_more: given out plus returned is more than was received and accepted. Deliveries without stock behind them,
 * a product that was never issued, or an issue the worker has not accepted yet (the flag says so). One flag per worker and day.</li>
 * <li>not_returned: after a round closed, packs were neither given out nor returned. A round closes when the worker's next
 * round starts, or close_after_days after their last delivery in it. Stock in the bag during a round is normal and never
 * flagged. One flag per worker and round, dated the day the round closed. A worker who received stock and gave none out
 * closes "round 0" close_after_days after the last issue.</li>
 * </ul>
 * A return counts only once the store confirmed it. A return the store has not confirmed is shown as return_unconfirmed, so
 * a claimed return cannot hide missing stock. Unconfirmed shipments themselves are R-LOAD-03 (UnconfirmedShipmentCheck).
 * Both run once the day is over, like a stock count at the end of the day. Each flag holds the block's usual share, so a
 * reviewer, or later a model, can compare the worker with their block.
 */
@Component
public class LoadMismatchCheck implements Check {
    static final String GAVE_OUT_MORE = "gave_out_more";
    static final String NOT_RETURNED = "not_returned";
    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);

    private final Supplier<List<Movement>> movements;
    private final Supplier<List<Given>> given;
    private final Supplier<Instant> now;
    private final Supplier<LocalDate> day;

    @Autowired
    LoadMismatchCheck(StockSource stock, CampaignDay clock, FieldWatchProperties properties) {
        this(stock::movements, stock::given, clock::now, properties::day);
    }

    /** Where the stock records, what was given out, the campaign time and the campaign day come from. Tests pass their own. */
    public LoadMismatchCheck(Supplier<List<Movement>> movements, Supplier<List<Given>> given, Supplier<Instant> now,
                             Supplier<LocalDate> day) {
        this.movements = movements;
        this.given = given;
        this.now = now;
        this.day = day;
    }

    @Override
    public String name() {
        return "load_mismatch";
    }

    @Override
    public List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone) {
        if (now.get().isBefore(day.get().plusDays(1).atStartOfDay(zone).toInstant())) return List.of();
        return evaluate(movements.get(), given.get(), day.get(), rule, campaign, zone);
    }

    /** The whole check, with everything passed in, so it can be tested without a database or a clock. */
    static List<Finding> evaluate(List<Movement> movements, List<Given> given, LocalDate day, Rule rule, String campaign, ZoneId zone) {
        String mode = Objects.toString(rule.params().get("mode"), GAVE_OUT_MORE);
        Limit limit = new Limit(rule.intParam("max_unaccounted_pct"), rule.intParam("min_units"));
        Instant dayEnd = day.plusDays(1).atStartOfDay(zone).toInstant();
        Map<String, List<Movement>> movedBy = movements.stream().collect(Collectors.groupingBy(Movement::workerRef));
        Map<String, List<Given>> givenBy = given.stream().collect(Collectors.groupingBy(Given::workerRef));
        List<String> workers = new ArrayList<>(movedBy.keySet());
        givenBy.keySet().stream().filter(w -> !movedBy.containsKey(w)).forEach(workers::add);

        List<Candidate> found = new ArrayList<>();
        for (String worker : workers) {
            List<Movement> moved = movedBy.getOrDefault(worker, List.of());
            List<Given> gave = givenBy.getOrDefault(worker, List.of());
            Candidate c = switch (mode) {
                case GAVE_OUT_MORE -> gaveOutMore(worker, moved, gave, day, dayEnd, limit);
                case NOT_RETURNED -> notReturned(worker, moved, gave, dayEnd, zone, limit,
                        Duration.ofDays(rule.intParam("close_after_days")));
                default -> throw new IllegalStateException("Unknown mode " + mode + " for rule " + rule.id());
            };
            if (c != null) found.add(c);
        }
        return toFindings(found, rule, campaign);
    }

    /** A share of what was received, and a number of packs. A gap is flagged only when it is above both. */
    record Limit(int pct, int units) {
        boolean exceeded(long gap, long received) {
            return gap >= units && BigDecimal.valueOf(gap).multiply(HUNDRED).compareTo(BigDecimal.valueOf(received).multiply(BigDecimal.valueOf(pct))) > 0;
        }
    }

    /** One product of one worker: what came in and went out. */
    record Ledger(String product, long accepted, long inTransit, long rejected, long given, long returned, long returnUnconfirmed) {
        long out() {
            return given + returned;
        }
    }

    /** A worker whose worst product went over the limit, before the block's usual share is added. */
    record Candidate(String worker, String area, LocalDate day, Instant eventAt, Ledger worst, long gap,
                     int productsOver, Map<String, Object> extra) {
        BigDecimal pct() {
            return share(gap, worst.accepted());
        }
    }

    private static Candidate gaveOutMore(String worker, List<Movement> moved, List<Given> gave, LocalDate day, Instant dayEnd, Limit limit) {
        List<Ledger> over = ledgers(moved, m -> true, gave, g -> true).stream()
                .filter(l -> l.accepted() == 0 && l.inTransit() == 0 && l.given() > 0 || limit.exceeded(l.out() - l.accepted(), l.accepted()))
                .toList();
        if (over.isEmpty()) return null;
        Ledger worst = over.stream().max(Comparator.comparing((Ledger l) -> share(l.out() - l.accepted(), l.accepted()))).get();
        Map<String, Object> extra = new LinkedHashMap<>();
        extra.put("never_issued", worst.accepted() + worst.inTransit() + worst.rejected() == 0);
        extra.put("in_transit_covers_gap", worst.inTransit() > 0 && worst.out() <= worst.accepted() + worst.inTransit());
        extra.put("last_issue_at", last(moved, m -> m.kind() == Kind.ISSUE && m.product().equals(worst.product())));
        extra.put("last_given_at", gave.stream().filter(g -> g.product().equals(worst.product())).map(Given::lastAt)
                .max(Comparator.naturalOrder()).map(Instant::toString).orElse(null));
        Instant eventAt = lastActivity(moved, gave, worst.product()).orElse(dayEnd);
        return new Candidate(worker, area(moved, gave), day, eventAt, worst, worst.out() - worst.accepted(), over.size(), extra);
    }

    private static Candidate notReturned(String worker, List<Movement> moved, List<Given> gave, Instant dayEnd, ZoneId zone,
                                         Limit limit, Duration closeAfter) {
        Round round = gave.isEmpty() ? nothingGiven(moved, dayEnd, closeAfter) : lastClosedRound(gave, dayEnd, closeAfter);
        if (round == null) return null;
        List<Ledger> over = ledgers(moved, m -> m.kind() == Kind.ISSUE ? !m.at().isAfter(round.lastGiven()) : !m.at().isAfter(round.closedAt()),
                gave, g -> g.cycle() <= round.cycle()).stream()
                .filter(l -> limit.exceeded(l.accepted() - l.out(), l.accepted()))
                .toList();
        if (over.isEmpty()) return null;
        Ledger worst = over.stream().max(Comparator.comparing((Ledger l) -> share(l.accepted() - l.out(), l.accepted()))).get();
        Map<String, Object> extra = new LinkedHashMap<>();
        extra.put("round", round.cycle());
        extra.put("round_closed_at", round.closedAt().toString());
        extra.put("round_closed_by", gave.isEmpty() ? "nothing_given_since_issue" : round.nextStarted() ? "next_round_started" : "no_delivery_since");
        extra.put("last_given_at", round.lastGiven().toString());
        return new Candidate(worker, area(moved, gave), LocalDate.ofInstant(round.closedAt(), zone), round.closedAt(),
                worst, worst.accepted() - worst.out(), over.size(), extra);
    }

    /** A round of one worker that is over by the end of the day. */
    record Round(int cycle, Instant lastGiven, Instant closedAt, boolean nextStarted) {}

    /** The worker's latest round that closed by the end of the day, or null. */
    static Round lastClosedRound(List<Given> gave, Instant dayEnd, Duration closeAfter) {
        TreeMap<Integer, List<Given>> byRound = gave.stream().collect(Collectors.groupingBy(Given::cycle, TreeMap::new, Collectors.toList()));
        Round closed = null;
        for (Map.Entry<Integer, List<Given>> e : byRound.entrySet()) {
            Instant lastGiven = e.getValue().stream().map(Given::lastAt).max(Comparator.naturalOrder()).get();
            Map.Entry<Integer, List<Given>> next = byRound.higherEntry(e.getKey());
            Instant nextFirst = next == null ? null : next.getValue().stream().map(Given::firstAt).min(Comparator.naturalOrder()).get();
            Instant idle = lastGiven.plus(closeAfter);
            boolean nextStarted = nextFirst != null && nextFirst.isBefore(idle);
            Instant closedAt = nextStarted ? nextFirst : idle;
            if (!closedAt.isAfter(dayEnd)) closed = new Round(e.getKey(), lastGiven, closedAt, nextStarted);
        }
        return closed;
    }

    /** A worker who received stock and gave none out: their round closes close_after_days after the last issue. Round 0. */
    static Round nothingGiven(List<Movement> moved, Instant dayEnd, Duration closeAfter) {
        Instant lastIssue = moved.stream().filter(m -> m.kind() == Kind.ISSUE).map(Movement::at).max(Comparator.naturalOrder()).orElse(null);
        if (lastIssue == null || lastIssue.plus(closeAfter).isAfter(dayEnd)) return null;
        return new Round(0, lastIssue, lastIssue.plus(closeAfter), false);
    }

    /** One ledger per product, from the movements and records that pass the filters. */
    static List<Ledger> ledgers(List<Movement> moved, Predicate<Movement> movement, List<Given> gave, Predicate<Given> giving) {
        Map<String, long[]> sums = new TreeMap<>(); // accepted, in transit, rejected, given, returned, return not confirmed
        for (Movement m : moved) {
            int slot = slot(m);
            if (slot >= 0 && movement.test(m)) sums.computeIfAbsent(m.product(), p -> new long[6])[slot] += m.quantity();
        }
        gave.stream().filter(giving).forEach(g -> sums.computeIfAbsent(g.product(), p -> new long[6])[3] += g.quantity());
        return sums.entrySet().stream().map(e -> new Ledger(e.getKey(), e.getValue()[0], e.getValue()[1], e.getValue()[2],
                e.getValue()[3], e.getValue()[4], e.getValue()[5])).toList();
    }

    /** Where a movement counts, or -1. A return the store refused stays with the worker, so it counts nowhere. */
    private static int slot(Movement m) {
        boolean confirmed = m.status() == null || "ACCEPTED".equals(m.status());
        if (m.kind() == Kind.RETURN) return confirmed ? 4 : "IN_TRANSIT".equals(m.status()) ? 5 : -1;
        return confirmed ? 0 : "IN_TRANSIT".equals(m.status()) ? 1 : 2;
    }

    private static List<Finding> toFindings(List<Candidate> found, Rule rule, String campaign) {
        Map<String, BigDecimal> blockMedian = new HashMap<>();
        found.stream().collect(Collectors.groupingBy(c -> LateSyncCheck.block(c.area()))).forEach((block, items) -> {
            List<BigDecimal> shares = items.stream().map(Candidate::pct).sorted().toList();
            blockMedian.put(block, shares.get((shares.size() - 1) / 2));
        });
        List<Finding> findings = new ArrayList<>();
        for (Candidate c : found) {
            Ledger l = c.worst();
            Map<String, Object> evidence = new LinkedHashMap<>();
            evidence.put("product", l.product());
            evidence.put("received_accepted", l.accepted());
            evidence.put("in_transit", l.inTransit());
            evidence.put("rejected", l.rejected());
            evidence.put("given_out", l.given());
            evidence.put("returned", l.returned());
            evidence.put("return_unconfirmed", l.returnUnconfirmed());
            evidence.put("gap_units", c.gap());
            evidence.put("products_over_limit", c.productsOver());
            evidence.putAll(c.extra());
            evidence.put("block_flagged_median_pct", blockMedian.get(LateSyncCheck.block(c.area())));
            findings.add(new Finding(rule, campaign, c.worker(), c.area(), c.day(), c.pct(),
                    BigDecimal.valueOf(rule.intParam("max_unaccounted_pct")), c.eventAt(), evidence));
        }
        return findings;
    }

    /** The gap as a share of what was received, in percent. Anything given out of nothing counts as 100%. */
    static BigDecimal share(long gap, long received) {
        if (received <= 0) return HUNDRED.setScale(1, RoundingMode.HALF_UP);
        return BigDecimal.valueOf(gap).multiply(HUNDRED).divide(BigDecimal.valueOf(received), 1, RoundingMode.HALF_UP);
    }

    /** Where the worker gave out stock most recently, else where they last received or returned it. */
    private static String area(List<Movement> moved, List<Given> gave) {
        return gave.stream().max(Comparator.comparing(Given::lastAt)).map(Given::areaPath)
                .orElseGet(() -> moved.get(moved.size() - 1).areaPath());
    }

    private static String last(List<Movement> moved, Predicate<Movement> which) {
        return moved.stream().filter(which).map(Movement::at).max(Comparator.naturalOrder()).map(Instant::toString).orElse(null);
    }

    private static Optional<Instant> lastActivity(List<Movement> moved, List<Given> gave, String product) {
        Instant lastMove = moved.stream().filter(m -> m.product().equals(product)).map(Movement::at).max(Comparator.naturalOrder()).orElse(null);
        Instant lastGiven = gave.stream().filter(g -> g.product().equals(product)).map(Given::lastAt).max(Comparator.naturalOrder()).orElse(null);
        if (lastMove == null) return Optional.ofNullable(lastGiven);
        return Optional.of(lastGiven == null || lastMove.isAfter(lastGiven) ? lastMove : lastGiven);
    }
}
