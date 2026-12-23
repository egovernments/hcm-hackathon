package org.egov.fieldwatch.engine;

import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Names for the area codes of the campaign and for the tenant, as HCM's own screens show them. HCM keeps them with its other translated texts.
 * Only for reading: no check uses a name, and without names everything still works with codes.
 */
@Slf4j
@Component
public class AreaNames {
    // The user may not have the right to read that table, and asking first costs no failed read, which would make every check rest.
    private static final String READABLE =
            "SELECT coalesce(has_table_privilege(to_regclass('%s')::oid, 'SELECT'), false) AS readable";
    private static final String NAMES = """
            SELECT DISTINCT ON (code) code, message FROM %s
            WHERE tenantid = split_part(:tenant, '.', 1) AND btrim(message) <> ''
                AND (module LIKE 'hcm-boundary-%%' AND replace(code, '/', '-') = ANY(:codes) OR code = :own)
            ORDER BY code, (locale = :locale) DESC, locale""";

    private final FieldWatchProperties properties;
    private final HcmDatabase hcm;
    private final CampaignDay day;
    private final String locale;
    private final Duration retry;
    private volatile Map<String, String> names;
    private volatile Instant next = Instant.MIN;

    AreaNames(FieldWatchProperties properties, HcmDatabase hcm, CampaignDay day, @Value("${fieldwatch.area-names.locale}") String locale,
              @Value("${fieldwatch.area-names.retry-after-failure}") Duration retry) {
        this.properties = properties;
        this.hcm = hcm;
        this.day = day;
        this.locale = locale;
        this.retry = retry;
    }

    /** Once, after the day is loaded. A name is never worth holding back a check, so a failed read waits long before the next. */
    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void load() {
        if (names != null || !properties.hasSource() || !day.isLoaded() || Instant.now().isBefore(next)) return;
        try {
            // Some states have an empty table of their own, which hides the shared one.
            Map<String, String> found = read("message");
            names = Map.copyOf(found.isEmpty() ? read("public.message") : found);
            log.info("Found {} names of areas and the tenant", names.size());
        } catch (HcmDatabase.RestingException e) {
            log.debug("Area names wait: {}", e.getMessage());
        } catch (RuntimeException e) {
            next = Instant.now().plus(retry);
            log.warn("No area names, showing codes: {}", NestedExceptionUtils.getMostSpecificCause(e).getMessage());
        }
    }

    private Map<String, String> read(String table) {
        Map<String, String> found = new HashMap<>();
        if (!hcm.query(READABLE.formatted(table), (rs, n) -> rs.getBoolean("readable")).get(0)) return found;
        String[] codes = hcm.areas().values().stream().flatMap(path -> Arrays.stream(path.split("/"))).filter(c -> !c.isEmpty())
                .distinct().toArray(String[]::new);
        hcm.query(NAMES.formatted(table), Map.of("codes", codes, "locale", locale, "own", tenantCode()),
                (rs, n) -> found.put(rs.getString("code").replace('/', '-'), rs.getString("message").trim()));
        return found;
    }

    /** False until the first read has worked or failed. An email cannot be corrected later, so it waits for this. */
    public boolean isSettled() {
        return names != null || !next.equals(Instant.MIN) || !properties.hasSource();
    }

    private String tenantCode() {
        return "TENANT_TENANTS_" + properties.tenant().toUpperCase(Locale.ROOT).replace('.', '_');
    }

    /** The name in the header of HCM's own screens, or null when HCM has none. */
    public String ofTenant() {
        Map<String, String> known = names;
        return known == null ? null : known.get(tenantCode());
    }

    /** The name of the smallest area in a path, or null when HCM has none. */
    public String of(String areaPath) {
        Map<String, String> known = names;
        if (known == null || areaPath == null) return null;
        List<String> codes = Arrays.stream(areaPath.split("/")).filter(c -> !c.isEmpty()).toList();
        return codes.isEmpty() ? null : known.get(codes.get(codes.size() - 1));
    }
}
