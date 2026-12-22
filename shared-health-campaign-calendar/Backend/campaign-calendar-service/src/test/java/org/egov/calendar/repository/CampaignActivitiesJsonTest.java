package org.egov.calendar.repository;

import org.egov.calendar.domain.Activity;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** The activities column: a JSON array, never null. */
class CampaignActivitiesJsonTest {

    @Test
    void writtenAndReadBack() {
        List<Activity> list = List.of(new Activity(1797206400000L, 1797638399999L, "Vaccination at health centres"),
                new Activity(1797638400000L, 1798243199999L, "House-to-house, \"door to door\""));

        String json = CampaignRepository.activitiesJson(list);

        assertThat(json).startsWith("[{").contains("\"what\":\"Vaccination at health centres\"");
        assertThat(CampaignRepository.activities(json)).isEqualTo(list);
    }

    @Test
    void noneIsAnEmptyArray() {
        assertThat(CampaignRepository.activitiesJson(null)).isEqualTo("[]");
        assertThat(CampaignRepository.activities("[]")).isEmpty();
        assertThat(CampaignRepository.activities(null)).isEmpty();
    }
}
