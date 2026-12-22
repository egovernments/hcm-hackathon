package org.egov.calendar.service;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.Activity;
import org.egov.calendar.domain.ClashSetting;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.ClashRepository;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.service.audit.CampaignDiff;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.BoundaryRef;
import org.egov.calendar.web.models.CampaignActivity;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.CampaignSearchCriteria;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** What happens during a campaign, as its team told it: checked, saved as whole days, returned, audited, in .ics. */
class CampaignActivitiesTest {

    private static final long DAY = 86_400_000L;
    private static final long DEC_14 = LocalDate.of(2026, 12, 14).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
    private static final long DEC_28_END = DEC_14 + 15 * DAY - 1;

    private final CalendarProperties properties = new CalendarProperties();
    private final CampaignValidator validator = new CampaignValidator(properties);

    private static CampaignActivity activity(long start, long end, String what) {
        return CampaignActivity.builder().startDate(start).endDate(end).what(what).build();
    }

    private static CampaignDetails campaign(List<CampaignActivity> activities) {
        return CampaignDetails.builder().id("CAL-1").campaignName("Measles outbreak response - Ouaddai")
                .projectType("MEASLES_RUBELLA").sourceSystem("MANUAL").startDate(DEC_14).endDate(DEC_28_END)
                .boundaries(List.of(BoundaryRef.builder().code("TD_OUADDAI").type("District").build()))
                .activities(activities).build();
    }

    private void refused(List<CampaignActivity> activities, String messagePart) {
        assertThatThrownBy(() -> validator.validateForUpsert(campaign(activities), true))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_ACTIVITIES);
                    assertThat(e.getErrors().get(ErrorCodes.INVALID_ACTIVITIES)).contains(messagePart);
                });
    }

    @Test
    void stepsInsideTheCampaignAreAccepted() {
        assertThatCode(() -> validator.validateForUpsert(campaign(List.of(
                activity(DEC_14, DEC_14 + 5 * DAY - 1, "Vaccination at health centres"),
                // the time of day does not matter: the last day at noon is still inside
                activity(DEC_14 + 12 * DAY, DEC_14 + 14 * DAY + 12 * 3_600_000L, "Catch-up in villages that were missed"))),
                true)).doesNotThrowAnyException();
        assertThatCode(() -> validator.validateForUpsert(campaign(null), true)).doesNotThrowAnyException();
        assertThatCode(() -> validator.validateForUpsert(campaign(List.of()), true)).doesNotThrowAnyException();
    }

    @Test
    void eachStepNeedsItsDatesAndWords() {
        refused(List.of(activity(DEC_14, DEC_14, " ")), "activities[0].what is required");
        refused(List.of(activity(DEC_14, DEC_14, "x".repeat(201))), "at most 200 characters");
        refused(List.of(CampaignActivity.builder().startDate(DEC_14).what("No end").build()), "needs startDate and endDate");
        refused(List.of(activity(DEC_14 + DAY, DEC_14, "Backwards")), "must not be before its startDate");
        List<CampaignActivity> withNull = new ArrayList<>();
        withNull.add(null);
        refused(withNull, "activities[0] needs startDate and endDate");
    }

    @Test
    void stepsOutsideTheCampaignAreRefused() {
        refused(List.of(activity(DEC_14 - DAY, DEC_14 + DAY, "Starts the day before")), "within the campaign's dates");
        refused(List.of(activity(DEC_14, DEC_28_END + 1, "Ends the day after")), "within the campaign's dates");
    }

    @Test
    void atMostTwentySteps() {
        refused(Collections.nCopies(21, activity(DEC_14, DEC_14, "Day one")), "the limit is 20");
    }

    @Test
    void savedAsWholeDaysTrimmedAndEarliestFirst() {
        List<Activity> saved = CampaignMapper.activities(List.of(
                activity(DEC_14 + 5 * DAY + 9 * 3_600_000L, DEC_14 + 11 * DAY + 3_600_000L, " House-to-house vaccination "),
                activity(DEC_14 + 8 * 3_600_000L, DEC_14 + 4 * DAY, "Vaccination at health centres")), ZoneOffset.UTC);

        assertThat(saved).containsExactly(
                new Activity(DEC_14, DEC_14 + 5 * DAY - 1, "Vaccination at health centres"),
                new Activity(DEC_14 + 5 * DAY, DEC_14 + 12 * DAY - 1, "House-to-house vaccination"));
        assertThat(CampaignMapper.activities(null, ZoneOffset.UTC)).isEmpty();
    }

    @Test
    void returnedInTheApiAndEmptyWhenNoneWereGiven() {
        StoredCampaign c = StoredCampaign.builder().id(UUID.randomUUID()).name("x").sourceSystem("MANUAL").status("PLANNED")
                .startDate(DEC_14).endDate(DEC_28_END)
                .activities(List.of(new Activity(DEC_14, DEC_14 + DAY - 1, "Vaccination at health centres"))).build();

        assertThat(CampaignMapper.toApi(c, ZoneOffset.UTC, LocalDate.of(2026, 12, 1)).getActivities())
                .containsExactly(activity(DEC_14, DEC_14 + DAY - 1, "Vaccination at health centres"));
        assertThat(CampaignMapper.toApi(c.toBuilder().activities(null).build(), ZoneOffset.UTC, LocalDate.of(2026, 12, 1))
                .getActivities()).isEmpty();
    }

    @Test
    void aChangedListIsInTheAuditLog() {
        StoredCampaign before = StoredCampaign.builder().id(UUID.randomUUID()).name("x").startDate(DEC_14).endDate(DEC_28_END)
                .activities(List.of()).build();
        StoredCampaign after = before.toBuilder()
                .activities(List.of(new Activity(DEC_14, DEC_14 + DAY - 1, "Vaccination at health centres"))).build();

        Map<String, Object> changes = CampaignDiff.changes(CampaignDiff.Snapshot.of(before, List.of(), List.of()),
                CampaignDiff.Snapshot.of(after, List.of(), List.of()));

        assertThat(changes).containsOnlyKeys("activities");
        assertThat(CampaignDiff.changes(CampaignDiff.Snapshot.of(after, List.of(), List.of()),
                CampaignDiff.Snapshot.of(after, List.of(), List.of()))).isEmpty();
    }

    @Test
    void listedInTheCalendarFile() {
        CampaignRepository campaigns = mock(CampaignRepository.class);
        ClashRuleRepository rules = mock(ClashRuleRepository.class);
        when(rules.findSetting(any())).thenReturn(new ClashSetting("default", "District", 14));
        StoredCampaign c = StoredCampaign.builder().id(UUID.randomUUID()).name("Measles outbreak response").sourceSystem("MANUAL")
                .externalId("CAL-1").projectType("MEASLES_RUBELLA").status("PLANNED").startDate(DEC_14).endDate(DEC_28_END)
                .createdTime(1L).lastModifiedTime(1L)
                .activities(List.of(new Activity(DEC_14, DEC_14 + 5 * DAY - 1, "Vaccination at health centres"),
                        new Activity(DEC_14 + 14 * DAY, DEC_28_END, "Catch-up"))).build();
        when(campaigns.searchForFeed(any(), anyInt())).thenReturn(List.of(c));
        CalendarFileService files = new CalendarFileService(campaigns, mock(ClashRepository.class), rules, properties,
                mock(TelemetryService.class), mock(CampaignLookup.class), validator);

        String ics = files.searchFile(new CampaignSearchCriteria()).content().replace("\r\n ", "");

        assertThat(ics).contains("What happens (told by the campaign team):")
                .contains("- 14 Dec 2026 to 18 Dec 2026: Vaccination at health centres")
                .contains("- 28 Dec 2026: Catch-up");
    }
}
