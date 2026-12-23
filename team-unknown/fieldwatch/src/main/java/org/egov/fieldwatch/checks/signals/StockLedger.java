package org.egov.fieldwatch.checks.signals;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.egov.fieldwatch.checks.Areas;
import org.egov.fieldwatch.checks.Measure;
import org.egov.fieldwatch.checks.Signal.Hit;
import org.egov.fieldwatch.engine.StockSource.Given;
import org.egov.fieldwatch.engine.StockSource.Kind;
import org.egov.fieldwatch.engine.StockSource.Movement;

/**
 * One product of one worker: what came in and went out. Shared by the two stock signals. A return counts only once the store
 * confirmed it. A return the store has not confirmed is shown as return_unconfirmed, so a claimed return cannot hide missing stock.
 */
record StockLedger(String product, long accepted, long inTransit, long rejected, long given, long returned, long returnUnconfirmed) {
    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);

    /** Everything one worker received, returned and gave out. */
    record Worker(String ref, List<Movement> moved, List<Given> gave) {
        /** Where the worker gave out stock most recently, else where they last received or returned it. */
        String area() {
            return gave.stream().max(Comparator.comparing(Given::lastAt)).map(Given::areaPath).orElseGet(() -> moved.get(moved.size() - 1).areaPath());
        }
    }

    static List<Worker> workers(List<Movement> movements, List<Given> given) {
        Map<String, List<Movement>> movedBy = movements.stream().collect(Collectors.groupingBy(Movement::workerRef));
        Map<String, List<Given>> givenBy = given.stream().collect(Collectors.groupingBy(Given::workerRef));
        List<String> refs = new ArrayList<>(movedBy.keySet());
        givenBy.keySet().stream().filter(w -> !movedBy.containsKey(w)).forEach(refs::add);
        return refs.stream().map(w -> new Worker(w, movedBy.getOrDefault(w, List.of()), givenBy.getOrDefault(w, List.of()))).toList();
    }

    /** One ledger per product, from the movements and records that pass the filters. */
    static List<StockLedger> of(Worker worker, Predicate<Movement> movement, Predicate<Given> giving) {
        Map<String, long[]> sums = new TreeMap<>(); // accepted, in transit, rejected, given, returned, return not confirmed
        for (Movement m : worker.moved()) {
            int slot = slot(m);
            if (slot >= 0 && movement.test(m)) sums.computeIfAbsent(m.product(), p -> new long[6])[slot] += m.quantity();
        }
        worker.gave().stream().filter(giving).forEach(g -> sums.computeIfAbsent(g.product(), p -> new long[6])[3] += g.quantity());
        return sums.entrySet().stream().map(e -> new StockLedger(e.getKey(), e.getValue()[0], e.getValue()[1], e.getValue()[2],
                e.getValue()[3], e.getValue()[4], e.getValue()[5])).toList();
    }

    /** Where a movement counts, or -1. A return the store refused stays with the worker, so it counts nowhere. */
    private static int slot(Movement m) {
        boolean confirmed = m.status() == null || "ACCEPTED".equals(m.status());
        if (m.kind() == Kind.RETURN) return confirmed ? 4 : "IN_TRANSIT".equals(m.status()) ? 5 : -1;
        return confirmed ? 0 : "IN_TRANSIT".equals(m.status()) ? 1 : 2;
    }

    long out() {
        return given + returned;
    }

    /** The gap as a share of what was received. Anything given out of nothing counts as 100%. */
    Measure share(long gap) {
        if (accepted <= 0) return Measure.of(gap > 0 ? HUNDRED : BigDecimal.ZERO, HUNDRED.setScale(1, RoundingMode.HALF_UP));
        BigDecimal times100 = BigDecimal.valueOf(gap).multiply(HUNDRED), received = BigDecimal.valueOf(accepted);
        return Measure.of(times100.divide(received, MathContext.DECIMAL64), times100.divide(received, 1, RoundingMode.HALF_UP));
    }

    Map<String, Object> evidence(long gap) {
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("product", product);
        evidence.put("received_accepted", accepted);
        evidence.put("in_transit", inTransit);
        evidence.put("rejected", rejected);
        evidence.put("given_out", given);
        evidence.put("returned", returned);
        evidence.put("return_unconfirmed", returnUnconfirmed);
        evidence.put("gap_units", gap);
        return evidence;
    }

    /** The block's usual share, so a reviewer, or later a model, can compare the worker with their block. */
    static Map<String, Object> compare(Hit hit, List<Hit> all) {
        String block = Areas.block(hit.reading().areaPath());
        List<BigDecimal> shares = all.stream().filter(h -> Areas.block(h.reading().areaPath()).equals(block)).map(h -> h.measure().shown()).sorted().toList();
        return Map.of("products_over_limit", hit.readings(), "block_flagged_median_pct", shares.get((shares.size() - 1) / 2));
    }

    static String text(Instant at) {
        return at == null ? null : at.toString();
    }
}
