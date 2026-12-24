package org.egov.calendar.service;

import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** Responsible data use: usage numbers from 1 to 4 are not shown, so they cannot point to one organisation. */
class TelemetrySmallCountsTest {

    @Test
    void countsFrom1To4AreLeftOutAndNamed_zeroAndLargerCountsAreShown() {
        TelemetryService.Small small = new TelemetryService.Small(5);
        assertThat(small.of("campaignsAdded", 0)).isZero();
        assertThat(small.of("activeOrganisations", 1)).isNull();
        assertThat(small.of("emailsSent", 4)).isNull();
        assertThat(small.of("clashesFlagged", 5)).isEqualTo(5L);
        assertThat(small.suppressed()).containsExactly("activeOrganisations", "emailsSent");
    }

    @Test
    void smallEntriesOfACountListAreLeftOut() {
        TelemetryService.Small small = new TelemetryService.Small(5);
        Map<String, Long> bySource = new LinkedHashMap<>();
        bySource.put("HCM", 40L);
        bySource.put("DHIS2", 2L);
        bySource.put("CSV", 0L);

        assertThat(small.map("campaignsInCalendarBySource", bySource)).containsOnlyKeys("HCM", "CSV");
        assertThat(small.suppressed()).containsExactly("campaignsInCalendarBySource.DHIS2");
    }

    @Test
    void zeroThresholdShowsEveryNumber() {
        TelemetryService.Small small = new TelemetryService.Small(0);
        assertThat(small.of("activeOrganisations", 1)).isEqualTo(1L);
        assertThat(small.suppressed()).isEmpty();
    }
}
