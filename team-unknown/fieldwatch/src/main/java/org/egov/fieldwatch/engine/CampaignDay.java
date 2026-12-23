package org.egov.fieldwatch.engine;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.stereotype.Component;

/**
 * The replayed day and its clock. Rows live in memory only and are never written to disk.
 * All engine and API times come from now(), never from the system clock.
 */
@Component
public class CampaignDay {
    private final FieldWatchProperties properties;
    private final Duration replayLength;
    private volatile List<Delivery> deliveries;
    private volatile Instant startedAt;

    CampaignDay(FieldWatchProperties properties, TuningProperties tuning) {
        this.properties = properties;
        this.replayLength = tuning.engine().replayLength();
    }

    void load(List<Delivery> rows) {
        startedAt = Instant.now();
        deliveries = List.copyOf(rows);
    }

    public boolean isLoaded() {
        return deliveries != null;
    }

    /** Midnight at the start of the day, in the campaign's own time zone. */
    Instant start() {
        return properties.day().atStartOfDay(properties.timezone()).toInstant();
    }

    /** The replay runs longer than the campaign day, so late records can still arrive. */
    Instant end() {
        return start().plus(replayLength);
    }

    public Instant now() {
        if (properties.day() == null) return Instant.now();
        if (properties.replaySpeed() <= 0) return end();
        if (startedAt == null) return start();
        long elapsed = Duration.between(startedAt, Instant.now()).toMillis();
        Instant now = start().plusMillis((long) (elapsed * properties.replaySpeed()));
        return now.isAfter(end()) ? end() : now;
    }

    /** What a rule sees when it runs at the given time. */
    public RunContext context(Instant time) {
        return new RunContext(arrivedBy(time), properties.campaign(), time, properties.day(), properties.timezone());
    }

    /** At speed 0 every flag and review gets the same time, so waiting times mean nothing. */
    public boolean standsStill() {
        return properties.day() != null && properties.replaySpeed() <= 0;
    }

    /** Only what the server had received by the given time. */
    public List<Delivery> arrivedBy(Instant time) {
        List<Delivery> all = deliveries;
        return all == null ? List.of() : all.stream().filter(d -> !d.arrivedAt().isAfter(time)).toList();
    }
}
