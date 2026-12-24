package org.egov.fieldwatch.campaigns;

import java.time.Instant;
import java.time.ZoneId;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.auth.Assignments;
import org.egov.fieldwatch.auth.SignIn;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.AreaNames;
import org.egov.fieldwatch.engine.CampaignDates;
import org.egov.fieldwatch.engine.CampaignType;
import org.springframework.stereotype.Component;

/** What others may know about a campaign of this service: its details, who manages it, and a sign-in to it. Each campaign has one of these. */
@Component
@RequiredArgsConstructor
public class RunningCampaign {
    private final FieldWatchProperties properties;
    private final AreaNames names;
    private final CampaignType type;
    private final CampaignDates dates;
    private final Assignments assignments;
    private final SignIn signIn;

    public String tenant() {
        return properties.tenant();
    }

    public String number() {
        return properties.campaign();
    }

    /** Null when it is not known yet, or when HCM has none. The same for the type and the dates. */
    public String name() {
        return names.ofCampaign();
    }

    public String type() {
        return type.known();
    }

    public CampaignDates.Dates dates() {
        return dates.known();
    }

    public ZoneId timezone() {
        return properties.timezone();
    }

    boolean isManagedBy(String userId, String tenant) {
        return !properties.campaign().isBlank() && tenant().equals(tenant) && new Viewer(userId, assignments.of(userId)).isCampaignManager();
    }

    /** Only for somebody who is signed in to another campaign of this service: one user id has one password in all of them. */
    public SignIn.Opened open(String userId, Instant until) {
        return signIn.goOn(userId, until);
    }
}
