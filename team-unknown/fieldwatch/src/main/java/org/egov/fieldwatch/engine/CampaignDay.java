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
 * All engine and API times come from now(), never from the system clock. Once the replay is over the clock goes on in real time, so
 * review deadlines pass, while the rules keep looking at the end of the replay: dataTime().
 */
@Component
public class CampaignDay {
    private final FieldWatchProperties properties;
    private final Duration replayLength;
    private final boolean clockGoesOn;
    private volatile List<Delivery> deliveries;
    private volatile Instant startedAt;
    private volatile Instant resumedAt;

    CampaignDay(FieldWatchProperties properties, TuningProperties tuning) {
        this.properties = properties;
        this.replayLength = tuning.engine().replayLength();
        this.clockGoesOn = tuning.engine().clockGoesOn();
    }

    /** lastEvent: the newest entry in the audit trail, or null. The clock goes on from there, so it never runs backwards after a restart. */
    void load(List<Delivery> rows, Instant lastEvent) {
        resumedAt = lastEvent == null || lastEvent.isBefore(end()) ? end() : lastEvent;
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
        double speed = properties.replaySpeed();
        if (startedAt == null) return speed <= 0 ? end() : start();
        Duration elapsed = Duration.between(startedAt, Instant.now());
        if (speed <= 0) return clockGoesOn ? resumedAt.plus(elapsed) : end();
        Duration replay = Duration.ofMillis((long) (replayLength.toMillis() / speed));
        if (elapsed.compareTo(replay) < 0) return start().plusMillis((long) (elapsed.toMillis() * speed));
        return clockGoesOn ? end().plus(elapsed.minus(replay)) : end();
    }

    /** The time up to which the rules see records: now, but never past the end of the replay. */
    public Instant dataTime() {
        Instant now = now();
        return properties.day() != null && now.isAfter(end()) ? end() : now;
    }

    /** What a rule sees when it runs at the given time. */
    public RunContext context(Instant time) {
        return new RunContext(arrivedBy(time), properties.campaign(), time, properties.day(), properties.timezone());
    }

    /** At speed 0 all flags of the day get the same time, so waiting times mean nothing. */
    public boolean standsStill() {
        return properties.day() != null && properties.replaySpeed() <= 0;
    }

    /** Only what the server had received by the given time. */
    public List<Delivery> arrivedBy(Instant time) {
        List<Delivery> all = deliveries;
        return all == null ? List.of() : all.stream().filter(d -> !d.arrivedAt().isAfter(time)).toList();
    }
}
