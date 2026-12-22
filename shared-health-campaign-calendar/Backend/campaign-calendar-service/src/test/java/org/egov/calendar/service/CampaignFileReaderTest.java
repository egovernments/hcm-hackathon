package org.egov.calendar.service;

import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Reading a partner's campaign file. */
class CampaignFileReaderTest {

    private static final String HEADER = "Campaign name,Campaign type,Start date,End date,Areas\n";
    private static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");

    @TempDir
    Path dir;

    private List<CampaignFileReader.Entry> csv(String text) throws IOException {
        Path f = Files.writeString(dir.resolve("c.csv"), text);
        return CampaignFileReader.read(f, "c.csv", "District", INDIA);
    }

    @Test
    void theTemplateIsAValidFile() throws IOException {
        var e = csv("\uFEFF" + CampaignFileReader.TEMPLATE).get(0);
        assertThat(e.errors()).isEmpty();
        assertThat(e.details().getAreas()).hasSize(2);
        assertThat(e.details().getAreas().get(0).getPath()).containsExactly("Nigeria", "Plateau", "Jos North");
        assertThat(e.details().getOwnerEmail()).isEqualTo("planner@example.org");
        assertThat(e.details().getSourceSystem()).isEqualTo("CSV");
    }

    @Test
    void datesAreWholeDaysInTheServiceTimeZone() throws IOException {
        var d = csv(HEADER + "P,POLIO,2027-11-10,2027-11-12,Nigeria / Bassa\n").get(0).details();
        assertThat(Instant.ofEpochMilli(d.getStartDate()).atZone(INDIA).toString()).startsWith("2027-11-10T00:00");
        assertThat(Instant.ofEpochMilli(d.getEndDate()).atZone(INDIA).toString()).startsWith("2027-11-12T23:59:59.999");
    }

    @Test
    void columnsMayComeInAnyOrderAndUnknownOnesAreIgnored() throws IOException {
        var d = csv("Notes,District,END DATE,start_date,Type,Name\nx,Nigeria / Bassa,2027-01-02,2027-01-01,SMC,\"A, B\"\n").get(0).details();
        assertThat(d.getCampaignName()).isEqualTo("A, B");
        assertThat(d.getProjectType()).isEqualTo("SMC");
    }

    @Test
    void aWrongRowSaysWhatIsWrongAndKeepsItsRowNumber() throws IOException {
        var rows = csv(HEADER + "Good,SMC,2027-01-01,2027-01-02,Nigeria / Bassa\n,,,,\nBad,,10/11/2027,2027-01-02,\n");
        assertThat(rows).hasSize(2);
        assertThat(rows.get(1).row()).isEqualTo(4);
        assertThat(rows.get(1).errors()).containsOnlyKeys(ErrorCodes.INVALID_DATES, ErrorCodes.INVALID_PROJECT_TYPE,
                ErrorCodes.INVALID_BOUNDARIES);
        assertThat(rows.get(1).errors().get(ErrorCodes.INVALID_DATES)).contains("10/11/2027", "2027-11-10");
    }

    @Test
    void endBeforeStartIsRefused() throws IOException {
        assertThat(csv(HEADER + "P,SMC,2027-01-05,2027-01-02,Nigeria / Bassa\n").get(0).errors())
                .containsKey(ErrorCodes.INVALID_DATES);
    }

    @Test
    void theSameRowGetsTheSameIdAndAChangedRowAnother() throws IOException {
        var rows = csv(HEADER + "P,SMC,2027-01-01,2027-01-02,Nigeria / Bassa\nP,SMC,2027-01-01,2027-01-02,Nigeria / Bassa\n"
                + "P,SMC,2027-01-01,2027-01-03,Nigeria / Bassa\n");
        assertThat(rows.get(0).details().getId()).isEqualTo(rows.get(1).details().getId());
        assertThat(rows.get(0).details().getId()).isNotEqualTo(rows.get(2).details().getId());
    }

    @Test
    void areaCodesCanBeUsedInsteadOfNames() throws IOException {
        var d = csv("Name,Type,Start,End,Area codes\nP,SMC,2027-01-01,2027-01-02,D1; D2\n").get(0).details();
        assertThat(d.getBoundaries()).extracting("code").containsExactly("D1", "D2");
        assertThat(d.getBoundaries()).extracting("type").containsOnly("District");
    }

    @Test
    void missingColumnsAreNamed() {
        assertThatThrownBy(() -> csv("Campaign name,Start date\nP,2027-01-01\n")).isInstanceOfSatisfying(CustomException.class,
                e -> assertThat(e.getErrors().get(ErrorCodes.INVALID_CAMPAIGN_FILE)).contains("campaign type", "end date", "areas"));
    }

    @Test
    void emptyTooLongAndUnreadableFilesAreRefused() throws IOException {
        assertThatThrownBy(() -> csv(HEADER)).isInstanceOf(CustomException.class);
        String row = "P,SMC,2027-01-01,2027-01-02,Nigeria / Bassa\n";
        assertThat(csv(HEADER + row.repeat(CampaignFileReader.MAX_ROWS))).hasSize(CampaignFileReader.MAX_ROWS);
        assertThatThrownBy(() -> csv(HEADER + row.repeat(CampaignFileReader.MAX_ROWS + 1))).isInstanceOf(CustomException.class);
        Path notExcel = Files.writeString(dir.resolve("c.xlsx"), "hello");
        assertThatThrownBy(() -> CampaignFileReader.read(notExcel, "c.xlsx", "District", INDIA)).isInstanceOf(CustomException.class);
    }

    @Test
    void readsExcelWithDateCellsAndAnEmptyRow() throws IOException {
        Path f = dir.resolve("c.xlsx");
        String sheet = "<worksheet><sheetData><row r=\"1\">" + text("A1", "Name") + text("B1", "Type") + text("C1", "Start date")
                + text("D1", "End date") + text("E1", "Areas") + "</row><row r=\"3\">" + text("A3", "P") + text("B3", "SMC")
                + "<c r=\"C3\"><v>46336</v></c><c r=\"D3\"><v>46337</v></c>" + text("E3", "Nigeria / Bassa")
                + "</row></sheetData></worksheet>";
        try (OutputStream out = Files.newOutputStream(f); ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("xl/worksheets/sheet1.xml"));
            zip.write(sheet.getBytes(StandardCharsets.UTF_8));
        }
        var e = CampaignFileReader.read(f, "c.xlsx", "District", INDIA).get(0);
        assertThat(e.row()).isEqualTo(3);
        assertThat(Instant.ofEpochMilli(e.details().getStartDate()).atZone(INDIA).toLocalDate()).hasToString("2026-11-10");
    }

    @Test
    void aSmallFileThatUnpacksToALotIsRefused() throws IOException {
        Path f = dir.resolve("big.xlsx");
        byte[] mb = new byte[1024 * 1024];
        java.util.Arrays.fill(mb, (byte) ' ');
        try (OutputStream out = Files.newOutputStream(f); ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("xl/worksheets/sheet1.xml"));
            zip.write("<worksheet><sheetData>".getBytes(StandardCharsets.UTF_8));
            for (int i = 0; i < 25; i++) {
                zip.write(mb);
            }
            zip.write("</sheetData></worksheet>".getBytes(StandardCharsets.UTF_8));
        }
        assertThat(Files.size(f)).isLessThan(100_000);
        assertThatThrownBy(() -> CampaignFileReader.read(f, "big.xlsx", "District", INDIA)).isInstanceOf(CustomException.class);
    }

    private static String text(String ref, String value) {
        return "<c r=\"" + ref + "\" t=\"inlineStr\"><is><t>" + value + "</t></is></c>";
    }
}
