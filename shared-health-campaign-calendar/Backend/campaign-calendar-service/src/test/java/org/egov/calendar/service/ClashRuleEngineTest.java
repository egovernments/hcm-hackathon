package org.egov.calendar.service;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.ZoneOffset;

import static org.assertj.core.api.Assertions.assertThat;

class ClashRuleEngineTest {

    private static long start(String date) {
        return LocalDate.parse(date).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
    }

    private static long end(String date) {
        return start(date) + ClashRuleEngine.DAY_MS - 1;
    }

    @Test
    void daysCountsEachCalendarDayOnce() {
        assertThat(ClashRuleEngine.days(start("2027-02-01"), end("2027-02-01"))).isEqualTo(1);
        assertThat(ClashRuleEngine.days(start("2027-02-01"), end("2027-02-05"))).isEqualTo(5);
        // HCM style: end at 23:59:59.000 rather than .999
        assertThat(ClashRuleEngine.days(start("2027-02-01"), end("2027-02-05") - 999)).isEqualTo(5);
    }
}
