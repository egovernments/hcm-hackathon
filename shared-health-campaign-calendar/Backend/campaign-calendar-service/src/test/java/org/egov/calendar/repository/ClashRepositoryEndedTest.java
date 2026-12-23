package org.egov.calendar.repository;

import org.junit.jupiter.api.Test;

import java.time.ZoneId;

import static org.assertj.core.api.Assertions.assertThat;

/** A flag whose campaign is over reads as ENDED, worked out in the calendar's time zone with no timed job. */
class ClashRepositoryEndedTest {

    @Test
    void anyZoneJavaKnowsIsUsedAndAnInvalidOneFallsBackToUtc() {
        assertThat(ClashRepository.zoneOf("Asia/Kolkata")).isEqualTo(ZoneId.of("Asia/Kolkata"));
        // an older name some databases do not know: it never reaches the database now
        assertThat(ClashRepository.zoneOf("Asia/Calcutta")).isEqualTo(ZoneId.of("Asia/Calcutta"));
        assertThat(ClashRepository.zoneOf(" Africa/Lagos ")).isEqualTo(ZoneId.of("Africa/Lagos"));
        assertThat(ClashRepository.zoneOf(null)).isEqualTo(ZoneId.of("UTC"));
        assertThat(ClashRepository.zoneOf("")).isEqualTo(ZoneId.of("UTC"));
        assertThat(ClashRepository.zoneOf("Not/AZone")).isEqualTo(ZoneId.of("UTC"));
    }

    @Test
    void todayIsWrittenAsANumberSoTheDatabaseNeedsNoTimeZone() {
        String sql = ClashRepository.effectiveStatus(1798050600000L);
        assertThat(sql).contains("c.status NOT IN ('RESOLVED', 'ENDED')")
                .contains("a.end_date < 1798050600000").contains("b.end_date < 1798050600000")
                .contains("a.status = 'COMPLETED'").contains("b.status = 'COMPLETED'")
                .contains("THEN 'ENDED' ELSE c.status END")
                .doesNotContain("TIME ZONE").doesNotContain("now()");
    }
}
