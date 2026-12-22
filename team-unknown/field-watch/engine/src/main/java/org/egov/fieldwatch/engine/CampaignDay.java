package org.egov.fieldwatch.engine;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.stereotype.Component;

/**
 * The replayed day and its clock. Rows live in memory only and are never written to disk.
 * All engine and API times come from now(), never from the system clock.
 */
@Component
public class CampaignDay {
    private final FieldWatchProperties properties;
    private volatile List<Delivery> deliveries;
    private volatile Instant startedAt;

    CampaignDay(FieldWatchProperties properties) {
        this.properties = properties;
    }

    void load(List<Delivery> rows) {
        startedAt = Instant.now();
        deliveries = List.copyOf(rows);
    }

    public boolean isLoaded() {
        return deliveries != null;
    }

    public Instant now() {
        if (properties.day() == null) return Instant.now();
        Instant start = properties.day().atStartOfDay(properties.timezone()).toInstant();
        Instant end = start.plus(Duration.ofDays(2));
        if (properties.replaySpeed() <= 0) return end;
        if (startedAt == null) return start;
        long elapsed = Duration.between(startedAt, Instant.now()).toMillis();
        Instant now = start.plusMillis((long) (elapsed * properties.replaySpeed()));
        return now.isAfter(end) ? end : now;
    }

    /** Only what the server had received by the given time. */
    public List<Delivery> arrivedBy(Instant time) {
        List<Delivery> all = deliveries;
        return all == null ? List.of() : all.stream().filter(d -> !d.arrivedAt().isAfter(time)).toList();
    }
}
