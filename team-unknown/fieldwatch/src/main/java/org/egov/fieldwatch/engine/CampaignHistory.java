package org.egov.fieldwatch.engine;

import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.stereotype.Component;

/** The campaign's earlier days, read one at a time so that a long campaign fits in memory. */
@Component
public class CampaignHistory {
    private final FieldWatchProperties properties;
    private final CampaignDay day;
    private final DeliverySource source;

    CampaignHistory(FieldWatchProperties properties, CampaignDay day, DeliverySource source) {
        this.properties = properties;
        this.day = day;
        this.source = source;
    }

    /** Up to this many days before the loaded one, newest first. None when HCM's database is not set. */
    public List<LocalDate> before(int days) {
        if (!properties.hasSource()) return List.of();
        LocalDate today = day.day();
        return today.minusDays(days).datesUntil(today).sorted(Comparator.reverseOrder()).toList();
    }

    public List<Delivery> load(LocalDate date) {
        return source.loadDay(date);
    }
}
