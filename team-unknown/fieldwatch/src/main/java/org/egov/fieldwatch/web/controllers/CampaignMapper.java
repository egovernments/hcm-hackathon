package org.egov.fieldwatch.web.controllers;

import java.time.Duration;
import org.egov.fieldwatch.auth.AuthProperties;
import org.egov.fieldwatch.auth.SignIn;
import org.egov.fieldwatch.campaigns.RunningCampaign;
import org.egov.fieldwatch.web.access.HcmUsers;
import org.egov.fieldwatch.web.models.Campaign;
import org.egov.fieldwatch.web.models.TokenResponse;

/** A campaign, and a sign-in to it, as the calls in the style of HCM show them. */
final class CampaignMapper {
    private CampaignMapper() {}

    static Campaign campaign(RunningCampaign c) {
        return Campaign.builder().tenantId(c.tenant()).campaignNumber(c.number()).campaignName(c.name()).projectType(c.type())
                .timezone(c.timezone().getId()).startDate(c.dates().start()).endDate(c.dates().end()).running(true).build();
    }

    static TokenResponse token(SignIn.Opened opened, Duration lasts, String tenant, AuthProperties auth) {
        return TokenResponse.builder().accessToken(opened.token()).tokenType("bearer").expiresIn(lasts.toSeconds()).scope("read")
                .userRequest(HcmUsers.of(opened.viewer(), tenant, auth)).build();
    }
}
