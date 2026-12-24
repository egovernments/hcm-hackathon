package org.egov.hcm.report.core.query;

import java.time.Clock;
import java.time.Duration;
import java.time.temporal.ChronoUnit;
import java.util.Set;
import org.egov.hcm.report.core.spec.FilterSetting;

final class SyncStatusBuilder implements DatasetBuilder {

    private static final String NOT_SYNCED_HOURS = "not_synced_hours";

    private final Clock clock;

    SyncStatusBuilder(Clock clock) {
        this.clock = clock;
    }

    @Override
    public Set<String> tables() {
        return Set.of();
    }

    @Override
    public Set<String> filters() {
        return Set.of(NOT_SYNCED_HOURS);
    }

    @Override
    public String relation(QueryBuilder.Build build) {
        String users = "SELECT * FROM " + build.mainTable() + " AS s WHERE " + build.scope("s.");
        FilterSetting hours = build.filter(NOT_SYNCED_HOURS);
        if (hours == null) {
            return users;
        }
        // Whole hours, because every page of a report builds its query again.
        long cutoff = clock.instant().truncatedTo(ChronoUnit.HOURS)
                .minus(Duration.ofHours(((Number) hours.values().getFirst()).longValue())).toEpochMilli();
        return users + " AND (s.last_synced_at IS NULL OR toUnixTimestamp64Milli(s.last_synced_at) < "
                + build.bind("Int64", cutoff) + ")";
    }
}
