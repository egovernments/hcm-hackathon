package org.egov.hcm.report.core.run;

import static org.assertj.core.api.Assertions.assertThat;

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
}
