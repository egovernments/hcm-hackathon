package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.OutsideHoursCheck;
import org.egov.fieldwatch.checks.Rule;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class OutsideHoursCheckTest {
    static final int LIMIT = 4;
    static final Rule RULE = new Rule("R-HOURS-01", 1, "outside_hours", "t", "medium",
            Map.of("start_hour", 5, "end_hour", 22, "max_events", LIMIT), "", "", true);
    static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");

    static Instant time(String local) {
        return LocalDateTime.parse(local).atZone(INDIA).toInstant();
    }

    static List<Delivery> deliveries(int count, String worker, String local) {
        return new ArrayList<>(Collections.nCopies(count, new Delivery(worker, "d1/b1/a1/", time(local), time(local))));
    }

    static List<Finding> run(List<Delivery> list, ZoneId zone) {
        return new OutsideHoursCheck().run(list, RULE, "c1", zone);
    }

    @ParameterizedTest
    @CsvSource({"3,false", "4,false", "5,true"})
    void flagsOnlyAboveTheLimit(int count, boolean flagged) {
        assertThat(!run(deliveries(count, "W-1", "2026-01-15T23:00:00"), INDIA).isEmpty()).isEqualTo(flagged);
    }

    @ParameterizedTest
    @CsvSource({"04:59:59,true", "05:00:00,false", "21:59:59,false", "22:00:00,true"})
    void workingHoursRunFromTheStartHourUpToTheEndHour(String clock, boolean flagged) {
        assertThat(!run(deliveries(LIMIT + 1, "W-1", "2026-01-15T" + clock), INDIA).isEmpty()).isEqualTo(flagged);
    }

    @Test
    void earlyAndLateOnOneDayCountTogether() {
        List<Delivery> list = new ArrayList<>();
        for (String clock : List.of("23:30", "22:15", "12:00", "04:10", "23:50", "09:00", "00:20", "22:40")) {
            list.add(new Delivery("W-1", "d1/b1/" + clock + "/", time("2026-01-15T" + clock), time("2026-01-16T10:00")));
        }
        assertThat(run(list, INDIA)).singleElement().satisfies(f -> {
            assertThat(f.fingerprint()).isEqualTo("R-HOURS-01|c1|W-1|2026-01-15");
            assertThat(f.measured()).isEqualByComparingTo("6");
            assertThat(f.threshold()).isEqualByComparingTo("4");
            assertThat(f.eventAt()).isEqualTo(time("2026-01-15T23:30")); // the fifth of the six
            assertThat(f.areaPath()).isEqualTo("d1/b1/23:30/");
            assertThat(f.evidence()).isEqualTo(Map.of("outside_hours", 6, "earliest", time("2026-01-15T00:20").toString(),
                    "latest", time("2026-01-15T23:50").toString(), "working_hours", "05:00 to 22:00"));
        });
    }

    @Test
    void workersAndDaysAreNotMixed() {
        List<Delivery> list = deliveries(LIMIT, "W-1", "2026-01-15T23:59:59");
        list.addAll(deliveries(LIMIT, "W-2", "2026-01-15T23:59:59"));
        list.addAll(deliveries(LIMIT, "W-1", "2026-01-16T00:00:00"));
        assertThat(run(list, INDIA)).isEmpty();
    }

    @Test
    void hoursAreInTheCampaignsTimeZone() {
        List<Delivery> list = deliveries(LIMIT + 1, "W-1", "2026-01-15T22:30:00");
        assertThat(run(list, INDIA)).singleElement().satisfies(f -> assertThat(f.day()).hasToString("2026-01-15"));
        assertThat(run(list, ZoneId.of("Africa/Maputo"))).isEmpty(); // 19:00 there
    }
}
