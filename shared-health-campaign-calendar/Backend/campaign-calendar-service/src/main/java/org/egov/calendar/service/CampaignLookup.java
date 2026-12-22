package org.egov.calendar.service;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.repository.CampaignRepository;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.Locale;
import java.util.UUID;

/** Finds a campaign by this service's id, or by its id in the system it came from (HCM ids are UUIDs). */
@Component
@RequiredArgsConstructor
public class CampaignLookup {

    private final CampaignRepository campaignRepository;

    /**
     * @param id           this service's id, or the campaign's id in the system it came from
     * @param sourceSystem that system (HCM when not given)
     * @return the campaign, or null when there is none
     */
    public StoredCampaign find(String id, String sourceSystem) {
        if (isUuid(id)) {
            StoredCampaign byId = campaignRepository.findById(UUID.fromString(id));
            if (byId != null) {
                return byId;
            }
        }
        String source = StringUtils.hasText(sourceSystem) ? sourceSystem.trim().toUpperCase(Locale.ROOT)
                : CampaignMapper.DEFAULT_SOURCE_SYSTEM;
        return campaignRepository.findIdBySource(source, id)
                .map(campaignRepository::findById)
                .orElse(null);
    }

    static boolean isUuid(String s) {
        if (s == null || s.length() != 36) {
            return false;
        }
        try {
            UUID.fromString(s);
            return true;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
}
