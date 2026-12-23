package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.stream.Stream;

/** Everything a signal may use: the day so far, and the rule's settings with the signal's defaults filled in. */
public record SignalInput(RunContext context, Rule rule, SignalInfo info) {
    public List<Delivery> arrived() {
        return context.arrived();
    }

    public Instant now() {
        return context.now();
    }

    public LocalDate day() {
        return context.day();
    }

    public ZoneId zone() {
        return context.zone();
    }

    public Instant dayStart() {
        return day().atStartOfDay(zone()).toInstant();
    }

    public Instant dayEnd() {
        return day().plusDays(1).atStartOfDay(zone()).toInstant();
    }

    public boolean dayIsOver() {
        return !now().isBefore(dayEnd());
    }

    public int number(String param) {
        return ((Number) value(param)).intValue();
    }

    public boolean flag(String param) {
        return (Boolean) value(param);
    }

    /** The rule's limit, for evidence that depends on it, such as how many records were late. The runner alone decides about flags. */
    public BigDecimal limit(String metric, Subject subject) {
        return Stream.concat(rule.when().stream(), rule.skipWhen().stream().flatMap(List::stream))
                .filter(c -> c.metric().equals(metric) && (c.subject() == null || c.subject() == subject)).map(Condition::limit)
                .findFirst().orElse(BigDecimal.ZERO);
    }

    private Object value(String param) {
        Object set = rule.params().get(param);
        if (set != null) return set;
        return info.params().stream().filter(p -> p.name().equals(param)).findFirst().orElseThrow().defaultValue();
    }
}
