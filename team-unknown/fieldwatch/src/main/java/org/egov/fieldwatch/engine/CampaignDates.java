package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** The first and the last moment of the campaign, as HCM's campaign manager saved them. Read again now and then, because a campaign can be made longer. */
@Slf4j
@Component
@RequiredArgsConstructor
public class CampaignDates {
    // As JSON, so a state without these columns has no dates instead of a failed read, which would make every check rest.
    private static final String SQL = """
            SELECT min((to_jsonb(c) ->> 'startdate')::bigint) AS first, max((to_jsonb(c) ->> 'enddate')::bigint) AS last
            FROM eg_cm_campaign_details c WHERE c.tenantid = :tenant AND c.campaignnumber = :campaign""";
    private static final Dates NONE = new Dates(null, null);

    /** In milliseconds, as HCM has them. Null when HCM has none. */
    public record Dates(Long start, Long end) {
        /** The first and the last moment are part of the campaign. Without both dates nobody can say that it runs. */
        public boolean include(Instant time) {
            return start != null && end != null && time.toEpochMilli() >= start && time.toEpochMilli() <= end;
        }
    }

    private final FieldWatchProperties properties;
    private final HcmDatabase hcm;
    private volatile Dates found;

    /** In the background, so a sign-in does not wait for HCM's database or take a connection from a running check. */
    @Scheduled(fixedDelayString = "${fieldwatch.campaign-dates.refresh}")
    void refresh() {
        if (!properties.hasSource()) return;
        try {
            found = hcm.query(SQL, (rs, n) -> new Dates(rs.getObject("first", Long.class), rs.getObject("last", Long.class))).get(0);
        } catch (RuntimeException e) {
            log.warn("The campaign's dates could not be read, {}: {}", found == null ? "will retry" : "keeping the last ones",
                    NestedExceptionUtils.getMostSpecificCause(e).getClass().getSimpleName());
        }
    }

    /** Without asking HCM, so one call can show several campaigns at once. */
    public Dates known() {
        Dates last = found;
        return last == null ? NONE : last;
    }

    /** Empty while they are not known, because HCM's database could not be read since the start. Then the next call asks again. */
    public Optional<Dates> find() {
        if (!properties.hasSource()) return Optional.of(NONE);
        if (found == null) refresh();
        return Optional.ofNullable(found);
    }
}
