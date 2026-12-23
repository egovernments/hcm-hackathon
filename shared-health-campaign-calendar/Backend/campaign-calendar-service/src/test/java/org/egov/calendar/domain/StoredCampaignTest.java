package org.egov.calendar.domain;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class StoredCampaignTest {

    @Test
    void aCampaignPulledInFromAPlatformIsRunByThatPlatformNotByWhoAddedIt() {
        assertThat(StoredCampaign.runBy("eGov", "DHIS2", "DHIS2-5b1c")).isEqualTo("DHIS2");
    }

    @Test
    void anyOtherCampaignIsRunByItsOrganisation() {
        assertThat(StoredCampaign.runBy("eGov", "MANUAL", "CAL-1")).isEqualTo("eGov");
        assertThat(StoredCampaign.runBy("eGov", "MANUAL", "MANUAL-1")).isEqualTo("eGov");
        assertThat(StoredCampaign.runBy("WHO", "CSV", "CSV-1")).isEqualTo("WHO");
        assertThat(StoredCampaign.runBy(null, "HCM", "HCM-1")).isNull();
        // named by the platform itself through the API, not pulled in by a partner
        assertThat(StoredCampaign.runBy("Ministry of Health", "DHIS2", "program-7")).isEqualTo("Ministry of Health");
    }
}
