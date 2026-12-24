package org.egov.fieldwatch.checks.signals;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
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
import org.springframework.stereotype.Component;

/**
 * Packs that were neither given out nor returned after a round closed. A round closes when the worker's next round starts, or
 * close_after_days after their last delivery in it. Stock in the bag during a round is normal and is not measured. Dated the day
 * the round closed. A worker who received stock and gave none out closes "round 0" close_after_days after the last issue.
 * One reading per worker and product, once the day is over.
 */
@Component
@RequiredArgsConstructor
public class LeftoverStock implements Signal {
    private static final SignalInfo INFO = SignalInfo.builder().code("leftover_stock").subject(Subject.WORKER)
            .description("What a worker received of a product and neither gave out nor returned after the round closed")
            .param(new SignalInfo.Param("close_after_days", "Days without a delivery until a round counts as closed", 1, 60, 7))
            .metric(new SignalInfo.Metric("not_returned_pct", "% of what was received", 0, 100))
            .metric(new SignalInfo.Metric("not_returned_packs", "packs", 0, 100_000))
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
        return in.dayIsOver() ? readings(source.movements(), source.given(), in) : List.of();
    }

    static List<Reading> readings(List<Movement> movements, List<Given> given, SignalInput in) {
        Duration closeAfter = Duration.ofDays(in.number("close_after_days"));
        List<Reading> readings = new ArrayList<>();
        for (StockLedger.Worker worker : StockLedger.workers(movements, given)) {
            Round round = worker.gave().isEmpty() ? nothingGiven(worker.moved(), in.dayEnd(), closeAfter)
                    : lastClosedRound(worker.gave(), in.dayEnd(), closeAfter);
            if (round == null) continue;
            List<StockLedger> ledgers = StockLedger.of(worker, m -> !m.at().isAfter(m.kind() == Kind.ISSUE ? round.lastGiven() : round.closedAt()),
                    g -> g.cycle() <= round.cycle());
            for (StockLedger ledger : ledgers) {
                long gap = ledger.accepted() - ledger.out();
                Map<String, Object> evidence = ledger.evidence(gap);
                evidence.put("round", round.cycle());
                evidence.put("round_closed_at", round.closedAt().toString());
                evidence.put("round_closed_by", worker.gave().isEmpty() ? "nothing_given_since_issue"
                        : round.nextStarted() ? "next_round_started" : "no_delivery_since");
                evidence.put("last_given_at", round.lastGiven().toString());
                readings.add(Reading.builder().workerRef(worker.ref()).areaPath(worker.area()).day(LocalDate.ofInstant(round.closedAt(), in.zone()))
                        .at(round.closedAt()).evidence(evidence)
                        .metrics(Map.of("not_returned_pct", ledger.share(gap), "not_returned_packs", Measure.of(gap))).build());
            }
        }
        return readings;
    }

    @Override
    public Map<String, Object> compare(Hit hit, List<Hit> all) {
        return StockLedger.compare(hit, all);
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
}
