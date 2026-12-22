package org.egov.calendar.service;

import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.UserRepository.User;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CampaignOwnerTest {

    private static final User A = new User(UUID.randomUUID(), "a", "a@example.org", "A", "Org", 1L, 1L);
    private static final User B = new User(UUID.randomUUID(), "b", "b@example.org", "B", "Org", 1L, 1L);

    private static StoredCampaign campaign(String source, User owner) {
        return StoredCampaign.builder().sourceSystem(source).createdBy(owner == null ? null : owner.id()).build();
    }

    private static void refused(StoredCampaign c, User user) {
        assertThatThrownBy(() -> CampaignOwner.require(c, user)).isInstanceOfSatisfying(CustomException.class, e -> {
            assertThat(e.getErrors()).containsKey(ErrorCodes.NOT_YOUR_CAMPAIGN);
            assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
        });
    }

    @Test
    void aPartnerChangesOnlyTheirOwn() {
        assertThatCode(() -> CampaignOwner.require(campaign("MANUAL", A), A)).doesNotThrowAnyException();
        refused(campaign("MANUAL", A), B);
        refused(campaign("CSV", A), null);
        refused(campaign("MANUAL", null), A);
    }

    @Test
    void hcmWorksAsBeforeAndIsClosedToPartners() {
        assertThatCode(() -> CampaignOwner.require(campaign("HCM", null), null)).doesNotThrowAnyException();
        // added by a partner in HCM's name before this rule: HCM can still update it
        assertThatCode(() -> CampaignOwner.require(campaign("HCM", A), null)).doesNotThrowAnyException();
        refused(campaign("HCM", null), A);
        refused(campaign("HCM", A), A);
    }
}
