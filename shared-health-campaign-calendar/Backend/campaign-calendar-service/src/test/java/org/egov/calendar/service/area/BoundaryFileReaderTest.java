package org.egov.calendar.service.area;

import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class BoundaryFileReaderTest {

    @TempDir
    Path dir;

    private Path csv(String content) throws IOException {
        Path f = dir.resolve("areas.csv");
        Files.writeString(f, content, StandardCharsets.UTF_8);
        return f;
    }

    @Test
    void readsACsvExportWithLevelsThenACodeColumn() throws IOException {
        Path f = csv("\uFEFFCountry,Province,District,Service Boundary Code,Latitude\n"
                + "Nigeria,,,NG,9.0\n"
                + "Nigeria,Plateau,,NG_PL,9.2\n"
                + "Nigeria,Plateau,\"Jos North, urban\",NG_PL_JN,9.9\n"
                + ",,,,\n");

        BoundaryFileReader.Table t = BoundaryFileReader.read(f, "Areas.CSV");

        assertThat(t.levelNames()).containsExactly("Country", "Province", "District");
        assertThat(t.rows()).hasSize(3);
        assertThat(t.rows().get(0)).isEqualTo(new BoundaryFileReader.Row(List.of("Nigeria", "", ""), "NG"));
        assertThat(t.rows().get(2).names()).containsExactly("Nigeria", "Plateau", "Jos North, urban");
        assertThat(t.rows().get(2).code()).isEqualTo("NG_PL_JN");
    }

    @Test
    void shortRowsGetBlankNamesAndCode() throws IOException {
        Path f = csv("Country,Province,Code\nMozambique\n");

        BoundaryFileReader.Table t = BoundaryFileReader.read(f, "a.csv");

        assertThat(t.rows()).containsExactly(new BoundaryFileReader.Row(List.of("Mozambique", ""), ""));
    }

    @Test
    void aHeaderWithoutLevelsBeforeTheCodeIsRefused() throws IOException {
        Path noCode = csv("Country,Province\nNigeria,Plateau\n");
        assertThatThrownBy(() -> BoundaryFileReader.read(noCode, "a.csv"))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_AREA_FILE));

        Path codeFirst = csv("Code,Country\nNG,Nigeria\n");
        assertThatThrownBy(() -> BoundaryFileReader.read(codeFirst, "a.csv"))
                .isInstanceOf(CustomException.class);
    }

    @Test
    void anEmptyFileIsRefused() throws IOException {
        Path f = csv("");
        assertThatThrownBy(() -> BoundaryFileReader.read(f, "a.csv"))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getMessage()).contains("empty"));
    }

    @Test
    void aFileThatIsNotAWorkbookIsRefused() throws IOException {
        Path f = dir.resolve("areas.xlsx");
        Files.writeString(f, "not a zip");
        assertThatThrownBy(() -> BoundaryFileReader.read(f, "areas.xlsx"))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_AREA_FILE));
    }

    @Test
    void readsAnXlsxWithSharedAndInlineStrings() throws IOException {
        String shared = "<sst><si><t>Country</t></si><si><t>District</t></si><si><t>Service Boundary Code</t></si>"
                + "<si><t>Mozambique</t></si><si><r><t>Moma</t></r></si></sst>";
        String sheet = "<worksheet><sheetData>"
                + "<row r='1'><c r='A1' t='s'><v>0</v></c><c r='B1' t='s'><v>1</v></c><c r='C1' t='s'><v>2</v></c></row>"
                + "<row r='2'><c r='A2' t='s'><v>3</v></c><c r='B2' t='s'><v>4</v></c>"
                + "<c r='C2' t='inlineStr'><is><t>MZ_MOMA</t></is></c></row>"
                + "<row r='3'><c r='A3' t='s'><v>3</v></c><c r='C3'><v>42</v></c></row>"
                + "</sheetData></worksheet>";
        Path f = dir.resolve("boundaries.xlsx");
        try (OutputStream out = Files.newOutputStream(f); ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("xl/sharedStrings.xml"));
            zip.write(shared.getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("xl/worksheets/sheet1.xml"));
            zip.write(sheet.getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }

        BoundaryFileReader.Table t = BoundaryFileReader.read(f, "boundaries.xlsx");

        assertThat(t.levelNames()).containsExactly("Country", "District");
        assertThat(t.rows()).containsExactly(
                new BoundaryFileReader.Row(List.of("Mozambique", "Moma"), "MZ_MOMA"),
                new BoundaryFileReader.Row(List.of("Mozambique", ""), "42"));
    }

    @Test
    void columnLettersBecomeIndexes() {
        assertThat(BoundaryFileReader.column("A1")).isZero();
        assertThat(BoundaryFileReader.column("C7")).isEqualTo(2);
        assertThat(BoundaryFileReader.column("Z10")).isEqualTo(25);
        assertThat(BoundaryFileReader.column("AA3")).isEqualTo(26);
        assertThat(BoundaryFileReader.column("AB12")).isEqualTo(27);
    }

    @Test
    void csvLinesKeepQuotedCommasAndDoubledQuotes() {
        assertThat(BoundaryFileReader.parseCsvLine("a,\"b, c\",\"say \"\"hi\"\"\",")).containsExactly(
                "a", "b, c", "say \"hi\"", "");
    }
}
