package org.egov.hcm.report.core.run;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;
import org.egov.hcm.report.core.run.ScheduleTiming.EffectiveEnd;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.Schedule.EndReasonEnum;
import org.egov.hcm.report.model.ScheduleParameters;
import org.egov.hcm.report.model.ScheduleParameters.WeekdayEnum;
import org.egov.hcm.report.model.ScheduleType;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.MethodSource;

class ScheduleTimingTests {

    static final ScheduleTiming TIMING = new ScheduleTiming();
    static final Instant NOW = Instant.parse("2026-12-23T10:00:00Z");
    static final LocalDate CREATED = LocalDate.parse("2026-12-23");

    static ScheduleParameters daily(String time) {
        return new ScheduleParameters().timeOfDay(time);
    }

    static ScheduleParameters weekly(String time, WeekdayEnum weekday) {
        return new ScheduleParameters().timeOfDay(time).weekday(weekday);
    }

    static ScheduleParameters monthly(String time, int day) {
        return new ScheduleParameters().timeOfDay(time).dayOfMonth(day);
    }

    static Instant next(ScheduleType type, ScheduleParameters p, String zone, String after) {
        return TIMING.next(type, p, ZoneId.of(zone), Instant.parse(after)).orElseThrow();
    }

    static ErrorCode refusal(Runnable call) {
        try {
            call.run();
        } catch (ReportException e) {
            return e.code();
        }
        return null;
    }

    @ParameterizedTest(name = "DAILY {0} {1} after {2} -> {3}")
    @CsvSource(delimiter = '|', value = {
            "America/New_York|02:30|2026-03-07T00:00:00Z|2026-03-07T07:30:00Z",
            "America/New_York|02:30|2026-03-07T12:00:00Z|2026-03-08T07:30:00Z",
            "America/New_York|02:30|2026-03-08T07:29:00Z|2026-03-08T07:30:00Z",
            "America/New_York|02:30|2026-03-08T07:30:00Z|2026-03-09T06:30:00Z",
            "America/New_York|12:00|2026-03-07T17:00:00Z|2026-03-08T16:00:00Z",
            "America/New_York|01:30|2026-10-31T12:00:00Z|2026-11-01T05:30:00Z",
            "America/New_York|01:30|2026-11-01T05:30:00Z|2026-11-02T06:30:00Z",
            "America/New_York|01:30|2026-11-01T05:45:00Z|2026-11-02T06:30:00Z",
            "America/New_York|01:30|2026-11-01T06:30:00Z|2026-11-02T06:30:00Z",
            "Europe/London|01:30|2026-03-28T12:00:00Z|2026-03-29T01:30:00Z",
            "Europe/London|01:30|2026-10-24T12:00:00Z|2026-10-25T00:30:00Z",
            "Europe/London|01:30|2026-10-25T00:30:00Z|2026-10-26T01:30:00Z",
            "Australia/Sydney|02:30|2026-10-03T00:00:00Z|2026-10-03T16:30:00Z",
            "Australia/Sydney|02:30|2026-04-03T12:00:00Z|2026-04-03T15:30:00Z",
            "Australia/Sydney|02:30|2026-04-03T15:30:00Z|2026-04-04T15:30:00Z",
            "Australia/Sydney|02:30|2026-04-04T15:30:00Z|2026-04-05T16:30:00Z",
            "Australia/Lord_Howe|02:15|2026-10-03T00:00:00Z|2026-10-03T15:45:00Z",
            "Asia/Kolkata|09:00|2026-12-23T03:00:00Z|2026-12-23T03:30:00Z",
            "Asia/Kolkata|09:00|2026-12-23T04:00:00Z|2026-12-24T03:30:00Z",
            "Asia/Kolkata|00:00|2026-12-23T18:29:59Z|2026-12-23T18:30:00Z",
            "Asia/Kathmandu|07:15|2026-12-23T00:00:00Z|2026-12-23T01:30:00Z",
            "Pacific/Apia|10:00|2011-12-29T00:00:00Z|2011-12-29T20:00:00Z",
            "Pacific/Apia|10:00|2011-12-29T20:00:00Z|2011-12-30T20:00:00Z",
            "Pacific/Apia|10:00|2011-12-30T20:00:00Z|2011-12-31T20:00:00Z",
            "UTC|23:59|2026-12-31T23:59:00Z|2027-01-01T23:59:00Z"})
    void dailyRunsAtTheLocalTimeInTheScheduleZone(String zone, String time, String after, String expected) {
        assertThat(next(ScheduleType.DAILY, daily(time), zone, after)).isEqualTo(Instant.parse(expected));
    }

    @ParameterizedTest(name = "WEEKLY {0} {2} {1} after {3} -> {4}")
    @CsvSource(delimiter = '|', value = {
            "America/New_York|02:30|SUNDAY|2026-03-01T12:00:00Z|2026-03-08T07:30:00Z",
            "America/New_York|09:00|MONDAY|2026-03-02T14:00:00Z|2026-03-09T13:00:00Z",
            "America/New_York|01:30|SUNDAY|2026-10-25T12:00:00Z|2026-11-01T05:30:00Z",
            "America/New_York|01:30|SUNDAY|2026-11-01T05:30:00Z|2026-11-08T06:30:00Z",
            "Asia/Kolkata|01:00|MONDAY|2026-12-20T00:00:00Z|2026-12-20T19:30:00Z",
            "Asia/Kolkata|01:00|MONDAY|2026-12-20T19:30:00Z|2026-12-27T19:30:00Z",
            "UTC|10:00|WEDNESDAY|2026-12-23T09:59:59Z|2026-12-23T10:00:00Z",
            "UTC|10:00|WEDNESDAY|2026-12-23T10:00:00Z|2026-12-30T10:00:00Z",
            "UTC|10:00|TUESDAY|2026-12-23T10:00:00Z|2026-12-29T10:00:00Z",
            "Pacific/Auckland|08:00|SATURDAY|2026-12-25T10:00:00Z|2026-12-25T19:00:00Z"})
    void weeklyRunsOnTheWeekdayOfTheScheduleZone(String zone, String time, String weekday, String after, String expected) {
        assertThat(next(ScheduleType.WEEKLY, weekly(time, WeekdayEnum.valueOf(weekday)), zone, after)).isEqualTo(Instant.parse(expected));
    }

    @ParameterizedTest(name = "MONTHLY {0} day {2} {1} after {3} -> {4}")
    @CsvSource(delimiter = '|', value = {
            "UTC|09:00|31|2026-01-31T09:00:00Z|2026-02-28T09:00:00Z",
            "UTC|09:00|31|2026-02-28T09:00:00Z|2026-03-31T09:00:00Z",
            "UTC|09:00|31|2026-03-31T09:00:00Z|2026-04-30T09:00:00Z",
            "UTC|09:00|31|2026-04-30T09:00:00Z|2026-05-31T09:00:00Z",
            "UTC|09:00|30|2026-01-30T09:00:00Z|2026-02-28T09:00:00Z",
            "UTC|09:00|30|2028-01-30T09:00:00Z|2028-02-29T09:00:00Z",
            "UTC|09:00|30|2028-02-29T09:00:00Z|2028-03-30T09:00:00Z",
            "UTC|09:00|29|2027-01-29T09:00:00Z|2027-02-28T09:00:00Z",
            "UTC|09:00|29|2028-01-29T09:00:00Z|2028-02-29T09:00:00Z",
            "UTC|09:00|29|2100-01-29T09:00:00Z|2100-02-28T09:00:00Z",
            "UTC|09:00|29|2100-02-28T09:00:00Z|2100-03-29T09:00:00Z",
            "UTC|09:00|15|2026-12-15T09:00:00Z|2027-01-15T09:00:00Z",
            "UTC|09:00|1|2026-12-31T23:00:00Z|2027-01-01T09:00:00Z",
            "UTC|09:00|31|2026-12-01T00:00:00Z|2026-12-31T09:00:00Z",
            "America/New_York|02:30|8|2026-02-08T12:00:00Z|2026-03-08T07:30:00Z",
            "America/New_York|01:30|1|2026-10-01T12:00:00Z|2026-11-01T05:30:00Z",
            "America/New_York|01:30|1|2026-11-01T05:30:00Z|2026-12-01T06:30:00Z",
            "Asia/Kolkata|00:30|31|2026-01-01T00:00:00Z|2026-01-30T19:00:00Z",
            "Asia/Kolkata|00:30|31|2026-01-30T19:00:00Z|2026-02-27T19:00:00Z"})
    void monthlyRunsOnTheDayOrTheLastDayOfAShorterMonth(String zone, String time, int day, String after, String expected) {
        assertThat(next(ScheduleType.MONTHLY, monthly(time, day), zone, after)).isEqualTo(Instant.parse(expected));
    }

    @Test
    void monthlyReturnsToTheConfiguredDayAfterAShortMonth() {
        List<Instant> runs = chain(ScheduleType.MONTHLY, monthly("09:00", 31), "UTC", "2026-01-01T00:00:00Z", 12);

        assertThat(runs).extracting(i -> i.toString().substring(0, 10)).containsExactly("2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30",
                "2026-07-31", "2026-08-31", "2026-09-30", "2026-10-31", "2026-11-30", "2026-12-31");
    }

    @Test
    void aDailyScheduleRunsOncePerLocalDateAcrossBothDaylightChanges() {
        for (String zone : List.of("America/New_York", "Europe/London", "Australia/Sydney", "Australia/Lord_Howe")) {
            for (String time : List.of("00:30", "01:30", "02:15", "02:30", "03:00")) {
                List<Instant> runs = chain(ScheduleType.DAILY, daily(time), zone, "2026-01-01T00:00:00Z", 365);
                List<LocalDate> dates = runs.stream().map(i -> i.atZone(ZoneId.of(zone)).toLocalDate()).toList();
                assertThat(dates).as(zone + " " + time).doesNotHaveDuplicates().isSorted();
                assertThat(runs).as(zone + " " + time).isSorted().doesNotHaveDuplicates();
                for (int i = 1; i < runs.size(); i++) {
                    assertThat(dates.get(i)).as(zone + " " + time + " run " + i).isEqualTo(dates.get(i - 1).plusDays(1));
                }
            }
        }
    }

    @Test
    void aWeeklyScheduleRunsEverySevenLocalDaysAcrossBothDaylightChanges() {
        List<Instant> runs = chain(ScheduleType.WEEKLY, weekly("02:30", WeekdayEnum.SUNDAY), "America/New_York", "2026-01-01T00:00:00Z", 52);
        List<LocalDate> dates = runs.stream().map(i -> i.atZone(ZoneId.of("America/New_York")).toLocalDate()).toList();

        for (int i = 1; i < dates.size(); i++) {
            assertThat(dates.get(i)).isEqualTo(dates.get(i - 1).plusWeeks(1));
        }
    }

    static List<Instant> chain(ScheduleType type, ScheduleParameters p, String zone, String start, int count) {
        List<Instant> runs = new ArrayList<>();
        Instant after = Instant.parse(start);
        for (int i = 0; i < count; i++) {
            after = TIMING.next(type, p, ZoneId.of(zone), after).orElseThrow();
            runs.add(after);
        }
        return runs;
    }

    @Test
    void nowIsDueAtTheMomentOfCreationAndNeverAgain() {
        ZoneId zone = ZoneId.of("UTC");

        assertThat(TIMING.first(ScheduleType.NOW, new ScheduleParameters(), zone, NOW)).contains(NOW);
        assertThat(TIMING.next(ScheduleType.NOW, new ScheduleParameters(), zone, NOW)).isEmpty();
        assertThat(TIMING.next(ScheduleType.NOW, new ScheduleParameters(), zone, NOW.minusSeconds(60))).isEmpty();
    }

    @Test
    void onceRunsAtRunAtOnlyAndAnotherIsNeverDue() {
        ScheduleParameters p = new ScheduleParameters().runAt(OffsetDateTime.parse("2026-12-24T09:00:00+05:30"));
        ZoneId zone = ZoneId.of("Asia/Kolkata");
        Instant runAt = Instant.parse("2026-12-24T03:30:00Z");

        assertThat(TIMING.first(ScheduleType.ONCE, p, zone, NOW)).contains(runAt);
        assertThat(TIMING.next(ScheduleType.ONCE, p, zone, NOW)).contains(runAt);
        assertThat(TIMING.next(ScheduleType.ONCE, p, zone, runAt.minusMillis(1))).contains(runAt);
        assertThat(TIMING.next(ScheduleType.ONCE, p, zone, runAt)).isEmpty();
        assertThat(TIMING.next(ScheduleType.ONCE, p, zone, runAt.plusSeconds(1))).isEmpty();
    }

    @Test
    void onceInThePastOrNowIsRefusedWithInvalidRequest() {
        ScheduleParameters past = new ScheduleParameters().runAt(OffsetDateTime.parse("2026-12-23T09:59:59Z"));
        ScheduleParameters present = new ScheduleParameters().runAt(OffsetDateTime.ofInstant(NOW, java.time.ZoneOffset.UTC));
        ScheduleParameters future = new ScheduleParameters().runAt(OffsetDateTime.parse("2026-12-23T10:00:01Z"));

        assertThat(refusal(() -> TIMING.validate(ScheduleType.ONCE, past, "UTC", NOW))).isEqualTo(ErrorCode.INVALID_REQUEST);
        assertThat(refusal(() -> TIMING.validate(ScheduleType.ONCE, present, "UTC", NOW))).isEqualTo(ErrorCode.INVALID_REQUEST);
        assertThat(refusal(() -> TIMING.validate(ScheduleType.ONCE, future, "UTC", NOW))).isNull();
    }

    static Stream<Arguments> refused() {
        return Stream.of(
                Arguments.of(ScheduleType.ONCE, new ScheduleParameters(), "UTC", "runAt"),
                Arguments.of(ScheduleType.DAILY, new ScheduleParameters(), "UTC", "timeOfDay"),
                Arguments.of(ScheduleType.DAILY, daily("24:00"), "UTC", "timeOfDay"),
                Arguments.of(ScheduleType.DAILY, daily("9:00"), "UTC", "timeOfDay"),
                Arguments.of(ScheduleType.DAILY, daily("12:60"), "UTC", "timeOfDay"),
                Arguments.of(ScheduleType.DAILY, daily("09:00:00"), "UTC", "timeOfDay"),
                Arguments.of(ScheduleType.WEEKLY, new ScheduleParameters().timeOfDay("09:00"), "UTC", "weekday"),
                Arguments.of(ScheduleType.WEEKLY, new ScheduleParameters().weekday(WeekdayEnum.MONDAY), "UTC", "timeOfDay"),
                Arguments.of(ScheduleType.MONTHLY, new ScheduleParameters().timeOfDay("09:00"), "UTC", "dayOfMonth"),
                Arguments.of(ScheduleType.MONTHLY, monthly("09:00", 0), "UTC", "dayOfMonth"),
                Arguments.of(ScheduleType.MONTHLY, monthly("09:00", 32), "UTC", "dayOfMonth"),
                Arguments.of(ScheduleType.MONTHLY, new ScheduleParameters().dayOfMonth(5), "UTC", "timeOfDay"),
                Arguments.of(ScheduleType.DAILY, daily("09:00"), "Mars/Phobos", "timezone"),
                Arguments.of(ScheduleType.DAILY, daily("09:00"), "+05:30", "timezone"),
                Arguments.of(ScheduleType.DAILY, daily("09:00"), "UTC+5", "timezone"),
                Arguments.of(ScheduleType.DAILY, daily("09:00"), "", "timezone"),
                Arguments.of(ScheduleType.DAILY, daily("09:00"), null, "timezone"),
                Arguments.of(ScheduleType.NOW, new ScheduleParameters(), "Nowhere/City", "timezone"));
    }

    @ParameterizedTest
    @MethodSource("refused")
    void aBadScheduleIsRefusedWithInvalidRequestNamingTheField(ScheduleType type, ScheduleParameters p, String zone, String field) {
        assertThatThrownBy(() -> TIMING.validate(type, p, zone, NOW)).isInstanceOf(ReportException.class).satisfies(e -> {
            ReportException refused = (ReportException) e;
            assertThat(refused.code()).isEqualTo(ErrorCode.INVALID_REQUEST);
            assertThat(refused.params().get("field")).endsWith(field);
        });
    }

    @Test
    void goodSchedulesPassAndFieldsTheTypeDoesNotUseAreIgnored() {
        ScheduleParameters everything = new ScheduleParameters().timeOfDay("09:00").weekday(WeekdayEnum.FRIDAY).dayOfMonth(12).runAt(OffsetDateTime.parse("2020-01-01T00:00:00Z"));

        TIMING.validate(ScheduleType.NOW, null, "Asia/Kolkata", NOW);
        TIMING.validate(ScheduleType.NOW, everything, "UTC", NOW);
        TIMING.validate(ScheduleType.DAILY, everything, "UTC", NOW);
        TIMING.validate(ScheduleType.WEEKLY, everything, "UTC", NOW);
        TIMING.validate(ScheduleType.MONTHLY, everything, "America/New_York", NOW);
        TIMING.validate(ScheduleType.DAILY, daily("00:00"), "Etc/UTC", NOW);
        TIMING.validate(ScheduleType.DAILY, daily("23:59"), "Pacific/Kiritimati", NOW);
    }

    @ParameterizedTest
    @EnumSource(ScheduleType.class)
    void everyScheduleTypeHasAnEntry(ScheduleType type) {
        ScheduleParameters all = new ScheduleParameters().timeOfDay("09:00").weekday(WeekdayEnum.MONDAY).dayOfMonth(1).runAt(OffsetDateTime.parse("2027-01-01T00:00:00Z"));

        assertThat(TIMING.first(type, all, ZoneId.of("UTC"), NOW)).isPresent();
    }

    @Test
    void theEarlierOfTheTwoEndDatesWinsAndNamesItsReason() {
        LocalDate user = LocalDate.parse("2027-01-15");
        LocalDate campaign = LocalDate.parse("2027-01-31");

        assertThat(ScheduleTiming.effectiveEnd(user, campaign, CREATED)).contains(new EffectiveEnd(user, EndReasonEnum.USER));
        assertThat(ScheduleTiming.effectiveEnd(null, campaign, CREATED)).contains(new EffectiveEnd(campaign, EndReasonEnum.CAMPAIGN_END));
        assertThat(ScheduleTiming.effectiveEnd(user, null, CREATED)).contains(new EffectiveEnd(user, EndReasonEnum.USER));
        assertThat(ScheduleTiming.effectiveEnd(null, null, CREATED)).isEmpty();
    }

    @Test
    void aCampaignShortenedBelowTheUserDateTakesOverAndATieKeepsTheUserDate() {
        LocalDate user = LocalDate.parse("2027-01-31");

        assertThat(ScheduleTiming.effectiveEnd(user, LocalDate.parse("2027-01-20"), CREATED)).contains(new EffectiveEnd(LocalDate.parse("2027-01-20"), EndReasonEnum.CAMPAIGN_END));
        assertThat(ScheduleTiming.effectiveEnd(user, user, CREATED)).contains(new EffectiveEnd(user, EndReasonEnum.USER));
    }

    @Test
    void aUserEndDateAfterTheCampaignEndIsRefusedWithInvalidRequest() {
        LocalDate campaign = LocalDate.parse("2027-01-31");

        assertThatThrownBy(() -> ScheduleTiming.checkUserEndDate(LocalDate.parse("2027-02-01"), campaign, CREATED, 30)).isInstanceOf(ReportException.class).satisfies(e -> {
            ReportException refused = (ReportException) e;
            assertThat(refused.code()).isEqualTo(ErrorCode.INVALID_REQUEST);
            assertThat(refused.params()).containsEntry("field", "schedule.endDate").containsEntry("campaignEndDate", "2027-01-31");
        });
        ScheduleTiming.checkUserEndDate(campaign, campaign, CREATED, 30);
        ScheduleTiming.checkUserEndDate(LocalDate.parse("2027-01-01"), campaign, CREATED, 30);
        ScheduleTiming.checkUserEndDate(null, campaign, CREATED, 30);
        ScheduleTiming.checkUserEndDate(LocalDate.parse("2030-01-01"), null, CREATED, 30);
    }

    @Test
    void afterTheCampaignEndedTheUserDateIsNeededAndLimited() {
        LocalDate ended = CREATED.minusDays(1);

        for (LocalDate refusedDate : new LocalDate[] {null, CREATED.plusDays(31)}) {
            assertThatThrownBy(() -> ScheduleTiming.checkUserEndDate(refusedDate, ended, CREATED, 30))
                    .isInstanceOfSatisfying(ReportException.class, e -> {
                        assertThat(e.code()).isEqualTo(ErrorCode.INVALID_REQUEST);
                        assertThat(e.params()).containsEntry("field", "schedule.endDate").containsEntry("campaignEndDate", ended.toString())
                                .containsEntry("latestEndDate", "2027-01-22");
                    });
        }
        ScheduleTiming.checkUserEndDate(CREATED.plusDays(30), ended, CREATED, 30);
        ScheduleTiming.checkUserEndDate(null, CREATED, CREATED, 30);
    }

    @Test
    void theUserDateEndsAScheduleMadeAfterTheCampaignEnded() {
        LocalDate user = CREATED.plusDays(10);

        assertThat(ScheduleTiming.effectiveEnd(user, CREATED.minusDays(1), CREATED)).contains(new EffectiveEnd(user, EndReasonEnum.USER));
        assertThat(ScheduleTiming.effectiveEnd(user, CREATED, CREATED)).contains(new EffectiveEnd(CREATED, EndReasonEnum.CAMPAIGN_END));
    }

    @ParameterizedTest(name = "end {0} in {1}: run {2} past end = {3}")
    @CsvSource(delimiter = '|', value = {
            "2026-12-31|Asia/Kolkata|2026-12-31T18:29:59Z|false",
            "2026-12-31|Asia/Kolkata|2026-12-31T18:30:00Z|true",
            "2026-12-31|UTC|2026-12-31T23:59:59Z|false",
            "2026-12-31|UTC|2027-01-01T00:00:00Z|true",
            "2026-12-31|America/New_York|2027-01-01T04:59:59Z|false",
            "2026-12-31|America/New_York|2027-01-01T05:00:00Z|true",
            "2026-12-31|Pacific/Auckland|2026-12-31T10:59:59Z|false",
            "2026-12-31|Pacific/Auckland|2026-12-31T11:00:00Z|true"})
    void theEndDateIsInclusiveInTheScheduleTimezone(String end, String zone, String run, boolean past) {
        EffectiveEnd effective = new EffectiveEnd(LocalDate.parse(end), EndReasonEnum.USER);

        assertThat(ScheduleTiming.pastEnd(Instant.parse(run), effective, ZoneId.of(zone))).isEqualTo(past);
    }

    @Test
    void noEndMeansNoRunIsPastIt() {
        assertThat(ScheduleTiming.pastEnd(Instant.parse("2099-01-01T00:00:00Z"), null, ZoneId.of("UTC"))).isFalse();
    }

    @Test
    void aRepeatingScheduleStopsOnTheFirstRunPastTheEnd() {
        ZoneId zone = ZoneId.of("Asia/Kolkata");
        EffectiveEnd end = new EffectiveEnd(LocalDate.parse("2026-12-25"), EndReasonEnum.USER);
        Optional<Instant> run = TIMING.first(ScheduleType.DAILY, daily("09:00"), zone, Instant.parse("2026-12-23T00:00:00Z"));
        int runs = 0;
        while (run.isPresent() && !ScheduleTiming.pastEnd(run.get(), end, zone)) {
            runs++;
            run = TIMING.next(ScheduleType.DAILY, daily("09:00"), zone, run.get());
        }

        assertThat(runs).isEqualTo(3);
    }
}
