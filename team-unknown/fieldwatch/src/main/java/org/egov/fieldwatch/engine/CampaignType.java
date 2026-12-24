package org.egov.fieldwatch.engine;

import java.util.List;
import java.util.Optional;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * The kind of campaign, as HCM's campaign manager saved it, such as MR-DN, AZT or SMC-VAS. What one campaign learned is offered only to
 * campaigns of the same kind, because a limit that fits one medicine or one way of giving it does not fit another.
 */
@Component
public class CampaignType {
    private static final Logger log = LoggerFactory.getLogger(CampaignType.class);
    // As JSON, so a state without that column has no type instead of a failed read, which would make every check rest.
    private static final String SQL = """
            SELECT to_jsonb(c) ->> 'projecttype' FROM eg_cm_campaign_details c
            WHERE c.tenantid = :tenant AND c.campaignnumber = :campaign AND coalesce(to_jsonb(c) ->> 'projecttype', '') <> '' LIMIT 1""";
    /** Longer is not a type HCM saves. Kept short, as it is shown and stored. */
    static final int MAX_LENGTH = 64;

    private final FieldWatchProperties properties;
    private final HcmDatabase hcm;
    private final String setting;
    private volatile String found;

    CampaignType(FieldWatchProperties properties, HcmDatabase hcm, @Value("${fieldwatch.campaign-type:}") String setting) {
        this.properties = properties;
        this.hcm = hcm;
        this.setting = setting == null ? "" : setting.strip();
    }

    /** FIELDWATCH_CAMPAIGN_TYPE when it is set, else HCM's. Empty when neither is known, so it matches only other campaigns of no known type. */
    public String get() {
        return find().orElse("");
    }

    /** In the background, so the list of campaigns does not wait for HCM's database. */
    @Scheduled(fixedDelayString = "${fieldwatch.campaign-dates.refresh}")
    void refresh() {
        if (properties.hasSource()) find();
    }

    /** Without asking HCM. Null when it is not known yet, or when HCM has none. */
    public String known() {
        String type = setting.isEmpty() ? found : clean(setting);
        return type == null || type.isEmpty() ? null : type;
    }

    /** Empty while HCM's database cannot be read. Then the next call asks again. */
    public Optional<String> find() {
        if (!setting.isEmpty()) return Optional.of(clean(setting));
        String type = found;
        if (type != null) return Optional.of(type);
        try {
            List<String> rows = hcm.query(SQL, (rs, n) -> rs.getString(1));
            type = rows.isEmpty() ? "" : clean(rows.get(0));
            found = type;
            return Optional.of(type);
        } catch (RuntimeException e) {
            log.warn("The campaign type could not be read: {}", NestedExceptionUtils.getMostSpecificCause(e).getClass().getSimpleName());
            return Optional.empty();
        }
    }

    static String clean(String type) {
        String kept = type.strip().replaceAll("[^A-Za-z0-9 _.-]", "");
        return kept.length() > MAX_LENGTH ? kept.substring(0, MAX_LENGTH) : kept;
    }
}
