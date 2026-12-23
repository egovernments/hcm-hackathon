package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.checks.Areas;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.engine.SyncSource;
import org.junit.jupiter.api.Test;

/** Late and missing syncs, with made-up workers. One campaign day, 15 January, in India time. */
class WorkerSyncsTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final Rule RULE = TestRules.real("R-SYNC-01");
    private static final Instant MIDNIGHT_AFTER = at("2026-01-16T00:00");

    static Instant at(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant();
    }

    static Delivery d(String worker, String area, String phone, String server) {
        return new Delivery(worker, area, at(phone), at(server));
    }

    static List<Finding> run(List<Delivery> arrived, List<SyncSource.Worker> workers, Instant now) {
        return run(RULE, arrived, workers, now);
    }

    static List<Finding> run(Rule rule, List<Delivery> arrived, List<SyncSource.Worker> workers, Instant now) {
        SyncSource source = mock(SyncSource.class);
        when(source.workers()).thenReturn(workers.stream().collect(Collectors.toMap(SyncSource.Worker::workerRef, w -> w)));
        return TestRules.run(new WorkerSyncs(source), rule, "CMP-1", arrived, now, DAY, ZONE);
    }

    /** A worker who delivered on the 14th, last synced at 18:00 that day, and whose next syncs are the given times. */
    static SyncSource.Worker silent(String worker, String area, String... syncs) {
        return new SyncSource.Worker(worker, area, true, at("2026-01-14T18:00"),
                Arrays.stream(syncs).map(WorkerSyncsTest::at).toList());
    }

    @Test
    void waitingExactly24HoursIsQuietAndOneMinuteMoreIsFlagged() {
        assertThat(run(List.of(d("W-1", "d1/b1/v1/", "2026-01-15T09:00", "2026-01-16T09:00")), List.of(), MIDNIGHT_AFTER)).isEmpty();
        List<Finding> found = run(List.of(d("W-1", "d1/b1/v1/", "2026-01-15T09:00", "2026-01-16T09:01")), List.of(), MIDNIGHT_AFTER);
        assertThat(found).singleElement().satisfies(f -> {
            assertThat(f.measured()).isEqualByComparingTo("24.0");
            assertThat(f.threshold()).isEqualByComparingTo("24");
            assertThat(f.eventAt()).isEqualTo(at("2026-01-16T09:00"));
            assertThat(f.evidence()).containsEntry("late_records", 1).containsEntry("records_that_day", 1)
                    .containsEntry("record_saved_at", at("2026-01-15T09:00").toString())
                    .containsEntry("record_arrived_at", at("2026-01-16T09:01").toString());
        });
    }

    @Test
    void twoLateRecordsOfOneWorkerGiveOneFlagWithTheLongestWait() {
        List<Delivery> arrived = new ArrayList<>(List.of(
                d("W-1", "d1/b1/v1/", "2026-01-15T08:00", "2026-01-16T10:00"),
                d("W-1", "d1/b1/v1/", "2026-01-15T09:00", "2026-01-16T20:00"),
                d("W-1", "d1/b1/v1/", "2026-01-15T10:00", "2026-01-15T10:30")));
        assertThat(run(arrived, List.of(), MIDNIGHT_AFTER)).singleElement().satisfies(f -> {
            assertThat(f.measured()).isEqualByComparingTo("35.0");
            assertThat(f.eventAt()).isEqualTo(at("2026-01-16T08:00"));
            assertThat(f.evidence()).containsEntry("late_records", 2).containsEntry("records_that_day", 3)
                    .containsKey("area_p90_wait_hours");
        });
    }

    @Test
    void aWorkerWhoSyncedNothingAllDayIsFlaggedAtMidnightWhileOthersInTheBlockWorked() {
        List<Delivery> others = List.of(d("W-2", "d1/b1/v2/", "2026-01-15T09:00", "2026-01-15T09:10"));
        List<SyncSource.Worker> workers = List.of(silent("W-1", "d1/b1/v1/"));
        assertThat(run(others, workers, at("2026-01-15T23:59"))).isEmpty();
        assertThat(run(others, workers, MIDNIGHT_AFTER)).singleElement().satisfies(f -> {
            assertThat(f.workerRef()).isEqualTo("W-1");
            assertThat(f.areaPath()).isEqualTo("d1/b1/v1/");
            assertThat(f.measured()).isEqualByComparingTo("30.0"); // 18:00 on the 14th to midnight after the 15th
            assertThat(f.eventAt()).isEqualTo(MIDNIGHT_AFTER);
            assertThat(f.evidence()).containsEntry("no_sync_on_day", true).containsEntry("others_working_in_block", 1)
                    .containsEntry("came_back_at", null);
        });
    }

    @Test
    void aQuietBlockIsARestDayNotAMissingSync() {
        List<Delivery> elsewhere = List.of(d("W-2", "d1/b2/v9/", "2026-01-15T09:00", "2026-01-15T09:10"));
        assertThat(run(elsewhere, List.of(silent("W-1", "d1/b1/v1/")), MIDNIGHT_AFTER)).isEmpty();
    }

    @Test
    void anySyncDuringTheDayOrNoWorkTheDayBeforeMeansNoFlag() {
        List<Delivery> others = List.of(d("W-2", "d1/b1/v2/", "2026-01-15T09:00", "2026-01-15T09:10"));
        SyncSource.Worker synced = silent("W-1", "d1/b1/v1/", "2026-01-15T23:59");
        SyncSource.Worker didNotWork = new SyncSource.Worker("W-3", "d1/b1/v1/", false, at("2026-01-13T18:00"), List.of());
        assertThat(run(others, List.of(synced, didNotWork), MIDNIGHT_AFTER)).isEmpty();
    }

    @Test
    void withoutAnEarlierSyncTheSilenceCountsFromTheDayBefore() {
        List<Delivery> others = List.of(d("W-2", "d1/b1/v2/", "2026-01-15T09:00", "2026-01-15T09:10"));
        SyncSource.Worker never = new SyncSource.Worker("W-1", "d1/b1/v1/", true, null, List.of(at("2026-01-16T20:00")));
        assertThat(run(others, List.of(never), at("2026-01-16T19:59"))).singleElement().satisfies(f -> {
            assertThat(f.measured()).isEqualByComparingTo("48.0");
            assertThat(f.evidence()).containsEntry("last_sync_before_day", null).containsEntry("came_back_at", null); // not back yet
        });
    }

    @Test
    void whenTheMissingRecordsArriveTheSameFlagGetsTheWait() {
        List<Delivery> arrived = List.of(
                d("W-2", "d1/b1/v2/", "2026-01-15T09:00", "2026-01-15T09:10"),
                d("W-1", "d1/b1/v1/", "2026-01-15T08:00", "2026-01-16T20:00"));
        List<Finding> found = run(arrived, List.of(silent("W-1", "d1/b1/v1/", "2026-01-16T20:00")), at("2026-01-16T21:00"));
        assertThat(found).singleElement().satisfies(f -> {
            assertThat(f.fingerprint()).isEqualTo("R-SYNC-01|CMP-1|W-1|2026-01-15");
            assertThat(f.measured()).isEqualByComparingTo("36.0"); // the record waited 36 h, longer than the 30 h of silence
            assertThat(f.eventAt()).isEqualTo(MIDNIGHT_AFTER);
            assertThat(f.evidence()).containsEntry("no_sync_on_day", true).containsEntry("late_records", 1)
                    .containsEntry("came_back_at", at("2026-01-16T20:00").toString());
        });
    }

    @Test
    void readsNoWorkersHistoryWhenNoSyncIsSwitchedOff() {
        Rule lateOnly = RULE.toBuilder().params(Map.of("flag_no_sync", false)).build();
        SyncSource source = mock(SyncSource.class);
        List<Delivery> late = List.of(d("W-1", "d1/b1/v1/", "2026-01-15T09:00", "2026-01-16T10:00"));
        assertThat(TestRules.run(new WorkerSyncs(source), lateOnly, "CMP-1", late, MIDNIGHT_AFTER, DAY, ZONE))
                .singleElement().extracting(Finding::workerRef).isEqualTo("W-1");
        verifyNoInteractions(source);
    }

    @Test
    void anAreaBelongsToTheBlockAboveIt() {
        assertThat(Areas.block("d1/b1/v1/")).isEqualTo("d1/b1/");
        assertThat(Areas.block("d1/")).isEqualTo("d1/");
        assertThat(Areas.block("d1/b1/v1")).isEqualTo("d1/b1/");
    }

    @Test
    void theAreasUsualWaitIsTheOneThatNineOutOfTenRecordsStayUnder() {
        List<Delivery> arrived = new ArrayList<>();
        arrived.add(d("W-1", "d1/b1/v1/", "2026-01-15T08:00", "2026-01-16T14:00")); // 30 hours, first in the list
        for (int hours = 9; hours > 0; hours--) {
            arrived.add(new Delivery("W-2", "d1/b1/v1/", at("2026-01-15T08:00"), at("2026-01-15T08:00").plusSeconds(hours * 3600L)));
        }
        assertThat(run(arrived, List.of(), MIDNIGHT_AFTER)).singleElement()
                .satisfies(f -> assertThat(f.evidence()).containsEntry("area_p90_wait_hours", new java.math.BigDecimal("9.0")));
    }

    @Test
    void aSyncBeforeTheDayStartedDoesNotCountAsASyncOnTheDay() {
        List<Delivery> others = List.of(d("W-2", "d1/b1/v2/", "2026-01-15T09:00", "2026-01-15T09:10"));
        assertThat(run(others, List.of(silent("W-1", "d1/b1/v1/", "2026-01-14T23:59")), MIDNIGHT_AFTER)).singleElement()
                .satisfies(f -> assertThat(f.evidence()).containsEntry("came_back_at", null)
                        .containsEntry("last_sync_before_day", at("2026-01-14T18:00").toString()));
    }

    @Test
    void withAShorterLimitTheFlagStartsWhenTheFirstRecordWasTooLate() {
        Rule twelve = TestRules.withLimit(RULE, "hours_without_sync", 12);
        List<Delivery> arrived = List.of(d("W-2", "d1/b1/v2/", "2026-01-15T09:00", "2026-01-15T09:10"),
                d("W-1", "d1/b1/v1/", "2026-01-15T08:00", "2026-01-16T20:00"));
        assertThat(run(twelve, arrived, List.of(silent("W-1", "d1/b1/v1/", "2026-01-16T20:00")), at("2026-01-16T21:00"))).singleElement()
                .satisfies(f -> assertThat(f.eventAt()).isEqualTo(at("2026-01-15T20:00")));
    }
}
