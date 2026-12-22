package org.egov.calendar.service;

import org.egov.calendar.domain.SourceKind;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.UserRepository.User;
import org.springframework.http.HttpStatus;

/** Everyone can see every campaign; a campaign a signed-in partner added is changed only by that partner. */
final class CampaignOwner {

    private CampaignOwner() {
    }

    /**
     * A signed-in partner may change only what they added. Without a sign-in (HCM Console has none here) only
     * campaigns from HCM, or added without a sign-in, can be changed.
     *
     * @param user the signed-in partner, or null
     */
    static void require(StoredCampaign campaign, User user) {
        requireNotHcm(campaign.getSourceSystem(), user);
        boolean hcm = SourceKind.of(campaign.getSourceSystem()) == SourceKind.HCM;
        boolean own = user == null ? hcm || campaign.getCreatedBy() == null : user.id().equals(campaign.getCreatedBy());
        if (!own) {
            throw notYours("Only the partner who added this campaign can change it or decide for it");
        }
    }

    /** HCM's campaigns are added and changed in HCM Console, never by a signed-in partner. */
    static void requireNotHcm(String sourceSystem, User user) {
        if (user != null && SourceKind.of(sourceSystem) == SourceKind.HCM) {
            throw notYours("This campaign comes from HCM: it can be changed only in HCM Console");
        }
    }

    private static CustomException notYours(String message) {
        return new CustomException(ErrorCodes.NOT_YOUR_CAMPAIGN, message, HttpStatus.FORBIDDEN);
    }
}
