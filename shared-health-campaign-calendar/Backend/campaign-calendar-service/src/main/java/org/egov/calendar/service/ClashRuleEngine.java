package org.egov.calendar.service;

import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.web.models.OtherCampaign;

/**
 * Small date and output helpers shared by the check and the calendar files. The overlap rules themselves are in
 * {@link org.egov.calendar.service.match.MatchEngine} ("Flagged_overlap_cases").
 */
public final class ClashRuleEngine {

    public static final long DAY_MS = 86_400_000L;

    private ClashRuleEngine() {
    }

    /** Calendar days covered by an inclusive window (an end at 23:59:59 counts its day once). */
    public static int days(long start, long end) {
        return (int) Math.max(1, (end - start + DAY_MS) / DAY_MS);
    }

    static OtherCampaign toOther(StoredCampaign c) {
        return OtherCampaign.builder()
                .id(c.getId().toString())
                .externalId(c.getExternalId())
                .campaignNumber(c.getCampaignNumber())
                .sourceSystem(c.getSourceSystem())
                .campaignName(c.getName())
                .projectType(c.getProjectType())
                .organisationName(c.runBy())
                .status(c.getStatus())
                .startDate(c.getStartDate())
                .endDate(c.getEndDate())
                .contactable(org.springframework.util.StringUtils.hasText(c.getOwnerEmail()) && !c.isOwnerEmailOptout())
                .build();
    }
}
