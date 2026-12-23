package org.egov.fieldwatch.engine;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** The name of the HCM environment the flags come from: what HCM's own screens show for this tenant in their header. It signs the summary emails. */
@Slf4j
@Component
public class EnvironmentName {
    private static final String NAME = """
            SELECT btrim(message) AS name FROM %s
            WHERE tenantid = split_part(:tenant, '.', 1) AND code = 'TENANT_TENANTS_' || upper(replace(:tenant, '.', '_')) AND btrim(message) <> ''
            ORDER BY (locale = :locale) DESC, locale LIMIT 1""";

    private final FieldWatchProperties properties;
    private final HcmDatabase hcm;
    private final CampaignDay day;
    private final String set;
    private final String locale;
    private final Duration retry;
    private volatile String found;
    private Instant next = Instant.MIN;

    EnvironmentName(FieldWatchProperties properties, HcmDatabase hcm, CampaignDay day, @Value("${fieldwatch.environment}") String set,
                    @Value("${fieldwatch.area-names.locale}") String locale, @Value("${fieldwatch.area-names.retry-after-failure}") Duration retry) {
        this.properties = properties;
        this.hcm = hcm;
        this.day = day;
        this.set = set.strip();
        this.locale = locale;
        this.retry = retry;
    }

    /** Once, after the day is loaded, so it never holds back a check. */
    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void load() {
        if (!set.isEmpty() || found != null || !properties.hasSource() || !day.isLoaded() || Instant.now().isBefore(next)) return;
        try {
            // Some states have an empty table of their own, which hides the shared one.
            List<String> names = read("message");
            if (names.isEmpty()) names = read("public.message");
            found = names.isEmpty() ? "" : names.get(0);
            if (found.isEmpty()) log.warn("HCM has no name for this tenant. Set FIELDWATCH_ENVIRONMENT to sign the summary emails with one");
        } catch (HcmDatabase.RestingException e) {
            log.debug("The environment's name waits: {}", e.getMessage());
        } catch (RuntimeException e) {
            next = Instant.now().plus(retry);
            log.warn("No name for the environment: {}", NestedExceptionUtils.getMostSpecificCause(e).getMessage());
        }
    }

    private List<String> read(String table) {
        if (!hcm.query(AreaNames.READABLE.formatted(table), (rs, n) -> rs.getBoolean("readable")).get(0)) return List.of();
        return hcm.query(NAME.formatted(table), Map.of("locale", locale), (rs, n) -> rs.getString("name"));
    }

    /** FIELDWATCH_ENVIRONMENT when set, else HCM's name, else FieldWatch. */
    public String get() {
        if (!set.isEmpty()) return set;
        return found == null || found.isEmpty() ? "FieldWatch" : found;
    }
}
