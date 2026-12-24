package org.egov.hcm.report.core.export;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.junit.jupiter.api.Test;

class FileNamesTests {

    private static final String PATTERN = "{templateCode}_{campaign}_{date}_{boundary}_{dateFrom}_{dateTo}";

    @Test
    void placeholdersAreFilled() {
        FileNames names = FileNames.of(PATTERN, Map.of("templateCode", "COVERAGE", "campaign", "CMP-01", "boundary", "BND_A",
                "dateFrom", "2026-04-01", "dateTo", "2026-04-30"), false);
        assertThat(names.forPart("s", 1, false, "csv")).isEqualTo("COVERAGE_CMP-01_BND_A_2026-04-01_2026-04-30.csv");
        assertThat(names.forPart("s", 2, true, "csv")).isEqualTo("COVERAGE_CMP-01_BND_A_2026-04-01_2026-04-30_part2.csv");
    }

    @Test
    void aCampaignNameIsMadeSafeAndTheDateSurvivesALongName() {
        assertThat(FileNames.of(PATTERN, Map.of("templateCode", "T", "campaign", "Campanha: Região / 1", "date", "2026-05-02"), false).base())
                .isEqualTo("T_Campanha_Região_1_2026-05-02");
        assertThat(FileNames.of(PATTERN, Map.of("templateCode", "t".repeat(60), "campaign", "c".repeat(200), "date", "2026-05-02",
                "boundary", "b".repeat(200), "dateFrom", "2026-04-01"), false).base()).contains("_2026-05-02_");
        assertThat(FileNames.of("{report}_{campaign}_{boundary}_{date}", Map.of("report", "r".repeat(200), "campaign", "c".repeat(200),
                "boundary", "Synthetic district one and synthetic district two", "date", "2026-05-02"), false).base())
                .endsWith("_Synthetic_district_one_and_synthetic_2026-05-02");
    }

    @Test
    void missingValuesLeaveNoGapsAndAnEmptyNameFallsBack() {
        assertThat(FileNames.of(PATTERN, Map.of("templateCode", "T", "dateTo", "2026-04-30"), false).base()).isEqualTo("T_2026-04-30");
        assertThat(FileNames.of(PATTERN, Map.of(), false).base()).isEqualTo("report");
        assertThat(FileNames.of(null, Map.of(), false).base()).isEqualTo("report");
    }

    @Test
    void hostileValuesBecomeSafe() {
        FileNames names = FileNames.of("{templateCode}_{boundary}", Map.of("templateCode", "../../etc/passwd",
                "boundary", "a\\b\u0000c\r\nd:e*f?g\"h<i>j|k"), false);
        assertThat(names.base()).isEqualTo("etc_passwd_a_b_c_d_e_f_g_h_i_j_k");
        assertThat(FileNames.of("{boundary}", Map.of("boundary", "..."), false).base()).isEqualTo("report");
        assertThat(FileNames.of("../{boundary}/x", Map.of("boundary", "b"), false).base()).isEqualTo("b_x");
        assertThat(FileNames.of("{boundary}", Map.of("boundary", "/abs/path"), false).base()).doesNotContain("/");
    }

    @Test
    void unicodeLettersStayAndLengthIsBounded() {
        assertThat(FileNames.of("{boundary}", Map.of("boundary", "प्रांत ए"), false).base()).isEqualTo("प्रांत_ए");
        String longValue = "x".repeat(500);
        assertThat(FileNames.of("{boundary}", Map.of("boundary", longValue), false).base()).hasSize(40);
        assertThat(FileNames.of("{a}{b}{c}{d}", Map.of("a", longValue, "b", longValue, "c", longValue, "d", longValue), false).base())
                .hasSizeLessThanOrEqualTo(150);
    }

    @Test
    void theLongestNameKeepsItsExtensionInAZip() {
        String name = new FileNames("b".repeat(150), true).forPart("k".repeat(90), 1000, true, "xlsx");
        assertThat(ZipPackager.entryName(name)).isEqualTo(name).endsWith("_part1000.xlsx");
    }

    @Test
    void sheetKeysJoinTheNameOnlyWhenAsked() {
        assertThat(new FileNames("r", true).forPart("a/b", 2, true, "csv")).isEqualTo("r_a_b_part2.csv");
        assertThat(new FileNames("r", false).forPart("a", 2, true, "csv")).isEqualTo("r_part2.csv");
    }
}
