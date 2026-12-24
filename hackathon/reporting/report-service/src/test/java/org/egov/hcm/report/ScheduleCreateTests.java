package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

class ScheduleCreateTests extends ScheduleTestSupport {

    @Test
    void createIsIdempotentByKey() throws Exception {
        JsonNode first = created(owner, "key-create-01", daily("08:00", "UTC"));
        assertThat(first.get("status").asString()).isEqualTo("ACTIVE");
        assertThat(first.get("nextRunAt").asString()).isEqualTo("2031-01-05T08:00:00Z");
        assertThat(first.get("effectiveEndDate").asString()).isEqualTo(CAMPAIGN_END.toString());
        assertThat(first.get("endReason").asString()).isEqualTo("CAMPAIGN_END");

        JsonNode again = created(owner, "key-create-01", daily("08:00", "UTC"));
        assertThat(again.get("id")).isEqualTo(first.get("id"));
        assertThat(audits(first.get("id").asString(), "SCHEDULE_CREATED")).isEqualTo(1);

        create(owner, "key-create-01", daily("09:00", "UTC")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.Errors[0].code").value("IDEMPOTENCY_KEY_CONFLICT"))
                .andExpect(jsonPath("$.Errors[0].params.idempotencyKey").value("key-create-01"));
    }

    @Test
    void aReplayReturnsTheFirstScheduleEvenAfterItsRunTimePassed() throws Exception {
        Map<String, Object> once = daily("08:00", "UTC");
        once.put("type", "ONCE");
        once.put("parameters", Map.of("runAt", "2031-01-05T07:00:00Z"));
        JsonNode first = created(owner, "key-replay-01", once);
        when(clock.instant()).thenReturn(Instant.parse("2031-01-05T09:00:00Z"));
        assertThat(created(owner, "key-replay-01", once).get("id")).isEqualTo(first.get("id"));
    }

    @Test
    void aKeyOlderThanTheWindowStartsANewSchedule() throws Exception {
        JsonNode first = created(owner, "key-window-01", daily("08:00", "UTC"));
        when(clock.instant()).thenReturn(NOW.plusSeconds(25 * 3600));
        JsonNode second = created(owner, "key-window-01", daily("09:00", "UTC"));
        assertThat(second.get("id")).isNotEqualTo(first.get("id"));
        assertThat(stored(first.get("id").asString()).get("status").asString()).isEqualTo("ACTIVE");
    }

    @Test
    void aRoleWithoutTheScheduleFeatureIsRefused() throws Exception {
        String team = UUID.randomUUID().toString();
        access.put(team, new Access("TEAM_SUPERVISOR", 5, "BND_LOCALITY_A1", CAMPAIGN_END));
        create(team, "key-feature-01", daily("08:00", "UTC")).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.Errors[0].code").value("FEATURE_NOT_ALLOWED"))
                .andExpect(jsonPath("$.Errors[0].params.feature").value("SCHEDULE"));
    }

    @Test
    void aFormatTheReportDoesNotOfferIsRefused() throws Exception {
        Map<String, Object> schedule = daily("08:00", "UTC");
        Map<String, Object> spec = new HashMap<>(spec("BENEFICIARY_LIST"));
        spec.put("format", "PDF");
        schedule.put("spec", spec);
        create(owner, "key-format-01", schedule).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_SPEC"))
                .andExpect(jsonPath("$.Errors[0].params.field").value("format"));
    }

    @Test
    void anEndDateAfterTheCampaignEndIsRefused() throws Exception {
        Map<String, Object> schedule = daily("08:00", "UTC");
        schedule.put("endDate", CAMPAIGN_END.plusDays(1).toString());
        create(owner, "key-end-01", schedule).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"))
                .andExpect(jsonPath("$.Errors[0].params.field").value("schedule.endDate"))
                .andExpect(jsonPath("$.Errors[0].params.campaignEndDate").value(CAMPAIGN_END.toString()));

        schedule.put("endDate", "2031-02-01");
        JsonNode earlier = created(owner, "key-end-02", schedule);
        assertThat(earlier.get("effectiveEndDate").asString()).isEqualTo("2031-02-01");
        assertThat(earlier.get("endReason").asString()).isEqualTo("USER");
    }

    @Test
    void aRepeatingScheduleForAnEndedCampaignNeedsAnEndDateWithinTheLimit() throws Exception {
        access.put(owner, new Access("NATIONAL_SUPERVISOR", 1, "BND_COUNTRY_A", LocalDate.parse("2031-01-04")));
        Map<String, Object> schedule = daily("08:00", "UTC");
        for (String refused : new String[] {null, "2031-02-05"}) {
            schedule.put("endDate", refused);
            create(owner, "key-after-01", schedule).andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST"))
                    .andExpect(jsonPath("$.Errors[0].params.field").value("schedule.endDate"))
                    .andExpect(jsonPath("$.Errors[0].params.campaignEndDate").value("2031-01-04"))
                    .andExpect(jsonPath("$.Errors[0].params.latestEndDate").value("2031-02-04"));
        }
        schedule.put("endDate", "2031-02-04");
        JsonNode last = created(owner, "key-after-02", schedule);
        assertThat(last.get("effectiveEndDate").asString()).isEqualTo("2031-02-04");
        assertThat(last.get("endReason").asString()).isEqualTo("USER");
    }

    @Test
    void theCampaignHasEndedOnlyWhenItsLastDayIsOverInTheScheduleTimezone() throws Exception {
        access.put(owner, new Access("NATIONAL_SUPERVISOR", 1, "BND_COUNTRY_A", LocalDate.parse("2031-01-04")));
        JsonNode lastDay = created(owner, "key-after-03", daily("21:00", "Pacific/Honolulu"));
        assertThat(lastDay.get("endReason").asString()).isEqualTo("CAMPAIGN_END");
    }

    @Test
    void aOneOffScheduleForAnEndedCampaignNeedsNoEndDate() throws Exception {
        access.put(owner, new Access("NATIONAL_SUPERVISOR", 1, "BND_COUNTRY_A", LocalDate.parse("2031-01-04")));
        Map<String, Object> schedule = daily("08:00", "UTC");
        schedule.put("type", "NOW");
        schedule.put("parameters", Map.of());
        assertThat(created(owner, "key-after-04", schedule).get("status").asString()).isEqualTo("ACTIVE");
        schedule.put("type", "ONCE");
        schedule.put("parameters", Map.of("runAt", "2031-01-10T08:00:00Z"));
        assertThat(created(owner, "key-after-05", schedule).get("status").asString()).isEqualTo("ACTIVE");
    }
}
