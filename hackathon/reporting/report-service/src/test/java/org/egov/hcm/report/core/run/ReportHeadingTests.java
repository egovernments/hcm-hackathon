package org.egov.hcm.report.core.run;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class ReportHeadingTests {

    @Test
    void wordingIsUsedWhereThereIsSome() {
        assertThat(RunExecutor.label(Map.of("HCM_REPORT_COLUMN_USERNAME", "User"), "HCM_REPORT_COLUMN_USERNAME")).isEqualTo("User");
    }

    @Test
    void aReportCodeWithoutWordingReadsAsWords() {
        Map<String, String> none = Map.of("HCM_REPORT_COLUMN_COVERAGE_PCT", "HCM_REPORT_COLUMN_COVERAGE_PCT");
        assertThat(RunExecutor.label(none, "HCM_REPORT_COLUMN_COVERAGE_PCT")).isEqualTo("Coverage pct");
        assertThat(RunExecutor.label(Map.of(), "HCM_REPORT_SHEET_DATA")).isEqualTo("Data");
    }

    @Test
    void anAreaTypeWithoutWordingReadsAsWords() {
        assertThat(RunExecutor.areaHeading(Map.of(), "ADMINISTRATIVE_POST")).isEqualTo("Administrative post");
        assertThat(RunExecutor.areaHeading(Map.of("LOCALITY", "Locality name"), "LOCALITY")).isEqualTo("Locality name");
    }

    @Test
    void anAreaCodeIsLeftAsItIs() {
        assertThat(RunExecutor.label(Map.of(), "BND_DISTRICT_A1")).isEqualTo("BND_DISTRICT_A1");
    }

    @Test
    void dateTimesInAListAreReadableAndInTheZoneOfTheReport() {
        ZonedDateTime time = ZonedDateTime.of(2026, 4, 1, 22, 30, 0, 0, ZoneOffset.UTC);
        assertThat(RunExecutor.listed(List.of(time, "text", 3), ZoneId.of("Asia/Kolkata"))).isEqualTo("2026-04-02 04:00, text, 3");
    }
}
