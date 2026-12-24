package org.egov.fieldwatch.checks.signals;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Stream;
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
 * Given out plus returned, against what was received and accepted. Deliveries without stock behind them, a product that was never
 * issued, or an issue the worker has not accepted yet (the evidence says so). One reading per worker and product, from the start of
 * the campaign, once the day is over, like a stock count at the end of the day.
 */
@Component
@RequiredArgsConstructor
public class WorkerStock implements Signal {
    private static final SignalInfo INFO = SignalInfo.builder().code("worker_stock").subject(Subject.WORKER)
            .description("What a worker gave out and returned of a product, against what they received and accepted")
            .metric(new SignalInfo.Metric("given_over_received_pct", "% of what was received", 0, 100))
            .metric(new SignalInfo.Metric("given_over_received_packs", "packs", 0, 100_000))
            .metric(new SignalInfo.Metric("given_without_stock", "1 when the product was given out and never sent to the worker, else 0", 0, 1))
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
        List<Reading> readings = new ArrayList<>();
        for (StockLedger.Worker worker : StockLedger.workers(movements, given)) {
            for (StockLedger ledger : StockLedger.of(worker, m -> true, g -> true)) {
                long gap = ledger.out() - ledger.accepted();
                boolean neverSent = ledger.accepted() == 0 && ledger.inTransit() == 0;
                readings.add(Reading.builder().workerRef(worker.ref()).areaPath(worker.area()).day(in.day())
                        .at(lastActivity(worker, ledger.product()).orElse(in.dayEnd())).evidence(evidence(worker, ledger, gap))
                        .metrics(Map.of("given_over_received_pct", ledger.share(gap), "given_over_received_packs", Measure.of(gap),
                                "given_without_stock", Measure.of(neverSent && ledger.given() > 0 ? 1 : 0))).build());
            }
        }
        return readings;
    }

    @Override
    public Map<String, Object> compare(Hit hit, List<Hit> all) {
        return StockLedger.compare(hit, all);
    }

    private static Map<String, Object> evidence(StockLedger.Worker worker, StockLedger ledger, long gap) {
        Map<String, Object> evidence = ledger.evidence(gap);
        evidence.put("never_issued", ledger.accepted() + ledger.inTransit() + ledger.rejected() == 0);
        evidence.put("in_transit_covers_gap", ledger.inTransit() > 0 && ledger.out() <= ledger.accepted() + ledger.inTransit());
        evidence.put("last_issue_at", StockLedger.text(worker.moved().stream()
                .filter(m -> m.kind() == Kind.ISSUE && m.product().equals(ledger.product())).map(Movement::at).max(Comparator.naturalOrder()).orElse(null)));
        evidence.put("last_given_at", StockLedger.text(worker.gave().stream()
                .filter(g -> g.product().equals(ledger.product())).map(Given::lastAt).max(Comparator.naturalOrder()).orElse(null)));
        return evidence;
    }

    private static Optional<Instant> lastActivity(StockLedger.Worker worker, String product) {
        return Stream.concat(worker.moved().stream().filter(m -> m.product().equals(product)).map(Movement::at),
                worker.gave().stream().filter(g -> g.product().equals(product)).map(Given::lastAt)).max(Comparator.naturalOrder());
    }
}
