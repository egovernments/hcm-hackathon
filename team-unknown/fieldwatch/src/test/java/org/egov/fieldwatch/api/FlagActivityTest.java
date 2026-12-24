package org.egov.fieldwatch.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** The hourly chart on the flag card, for a worker and for an area. */
class FlagActivityTest {
    private static final Instant NOW = Instant.parse("2026-01-16T18:30:00Z");
    private static final Viewer VIEWER = new Viewer("s1", List.of(new Viewer.Area("d1/", 1)));
    private final FlagRepository flags = mock(FlagRepository.class);
    private final CampaignDay day = mock(CampaignDay.class);
    private final FlagService service = new FlagService(flags, day, new FieldWatchProperties("", ZoneId.of("Asia/Kolkata"), "", "",
            LocalDate.of(2026, 1, 15), List.of(), List.of(), 0, 0, ""));

    private static Delivery given(String worker, String area, String occurred, String arrived) {
        return new Delivery(worker, area, Instant.parse(occurred), Instant.parse(arrived));
    }

    @BeforeEach
    void oneDay() {
        when(day.now()).thenReturn(NOW);
        when(day.arrivedBy(NOW)).thenReturn(List.of(
                given("W-1", "d1/b1/a1/", "2026-01-15T04:10:00Z", "2026-01-15T12:00:00Z"), // 09:40 in India
                given("W-1", "d1/b1/a2/", "2026-01-15T04:20:00Z", "2026-01-15T12:00:00Z"),
                given("W-1", "d1/b1/a1/", "2026-01-15T18:00:00Z", "2026-01-16T03:00:00Z"), // 23:30
                given("W-1", "d1/b1/a1/", "2026-01-15T19:00:00Z", "2026-01-16T03:05:00Z"), // already the 16th
                given("W-2", "d1/b1/a1/", "2026-01-15T04:15:00Z", "2026-01-16T03:10:00Z"),
                given("W-2", "d1/b1/a1/", "2026-01-15T04:16:00Z", "2026-01-16T03:10:00Z")));
        when(flags.othersOfWorker(any(), any())).thenReturn(List.of());
    }

    private Dto.Activity activityOf(String worker) {
        Dto.Flag flag = new Dto.Flag(7, "NEW", "high", 1, 1, "", "", "", "aa", "c1", worker, null, "d1/b1/a1/", null, LocalDate.of(2026, 1, 15), null,
                BigDecimal.TEN, BigDecimal.ONE, null, null, NOW, NOW, null, null, List.of(), List.of(), null, null, null, null);
        when(flags.find(anyLong(), any())).thenReturn(Optional.of(flag));
        return service.activity(7, VIEWER);
    }

    @Test
    void countsAWorkersDayInLocalHours() {
        Dto.Activity activity = activityOf("W-1");
        assertThat(activity.hours()).extracting(Dto.HourCount::hour, Dto.HourCount::deliveries)
                .containsExactly(tuple(9, 2L), tuple(23, 1L));
        assertThat(activity.lastSyncAt()).isEqualTo("2026-01-16T03:00:00Z");
    }

    @Test
    void comparesEachHourWithTheOtherWorkersNearby() {
        List<Delivery> all = new ArrayList<>(List.of(
                given("W-1", "d1/b1/a1/", "2026-01-15T04:10:00Z", "2026-01-15T12:00:00Z"),
                given("W-9", "d2/b9/a9/", "2026-01-15T06:10:00Z", "2026-01-15T12:00:00Z"))); // another district
        // At 9 the others in the block have 0, 1, 2, 3 and 4, and only one of them worked at 10.
        for (int worker = 2; worker <= 6; worker++) {
            all.add(given("W-" + worker, "d1/b1/a2/", worker == 2 ? "2026-01-15T04:40:00Z" : "2026-01-15T04:10:00Z", "2026-01-15T12:00:00Z"));
            for (int more = 4; more <= worker; more++) all.add(given("W-" + worker, "d1/b1/a2/", "2026-01-15T04:12:00Z", "2026-01-15T12:00:00Z"));
        }
        when(day.arrivedBy(NOW)).thenReturn(all);
        assertThat(activityOf("W-1").usualHours()).containsExactly(new Dto.HourCount(9, 2L));
        assertThat(activityOf(null).usualHours()).isEmpty();
        when(day.arrivedBy(NOW)).thenReturn(all.stream().filter(d -> !d.workerRef().equals("W-6")).toList()); // four others are too few
        assertThat(activityOf("W-1").usualHours()).isEmpty();
    }

    @Test
    void aFlagAboutAnAreaCountsEveryoneThere() {
        Dto.Activity activity = activityOf(null);
        assertThat(activity.hours()).extracting(Dto.HourCount::hour, Dto.HourCount::deliveries)
                .containsExactly(tuple(9, 3L), tuple(23, 1L));
        assertThat(activity.lastSyncAt()).isEqualTo("2026-01-16T03:10:00Z");
    }
}
