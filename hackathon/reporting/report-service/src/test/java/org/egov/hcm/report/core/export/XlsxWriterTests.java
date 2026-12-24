package org.egov.hcm.report.core.export;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.HashSet;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import org.dhatim.fastexcel.reader.Cell;
import org.dhatim.fastexcel.reader.CellType;
import org.dhatim.fastexcel.reader.ReadableWorkbook;
import org.dhatim.fastexcel.reader.Row;
import org.dhatim.fastexcel.reader.Sheet;
import org.egov.hcm.report.core.export.ReportWriter.Column;
import org.egov.hcm.report.core.export.ReportWriter.Facts;
import org.egov.hcm.report.core.export.ReportWriter.Options;
import org.egov.hcm.report.core.export.ReportWriter.Part;
import org.egov.hcm.report.model.ColumnType;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class XlsxWriterTests {

    private static final Options UTC = new Options(ZoneOffset.UTC, true, true, 31);

    @TempDir
    Path dir;

    private final XlsxWriter writer = new XlsxWriter();

    private static Column column(String code, ColumnType type) {
        return new Column(code, code.toUpperCase(), type, null);
    }

    private static ReportWriter.Sheet sheet(String name, Column... columns) {
        return new ReportWriter.Sheet(name, name, List.of(columns));
    }

    private Path write(Options options, ReportWriter.Sheet sheet, Object[]... rows) {
        Path file = dir.resolve("out.xlsx");
        try (Part part = writer.open(file, options)) {
            part.beginSheet(sheet);
            for (Object[] row : rows) {
                part.row(row);
            }
            part.endSheet();
        }
        return file;
    }

    private static String entry(Path file, String name) throws IOException {
        try (ZipFile zip = new ZipFile(file.toFile())) {
            ZipEntry e = zip.getEntry(name);
            try (InputStream in = zip.getInputStream(e)) {
                return new String(in.readAllBytes(), StandardCharsets.UTF_8);
            }
        }
    }

    private static List<Row> rows(Path file, int sheetIndex) throws IOException {
        try (ReadableWorkbook book = new ReadableWorkbook(file.toFile())) {
            return book.getSheet(sheetIndex).orElseThrow().read();
        }
    }

    @Test
    void cellTypesComeBackAsWritten() throws IOException {
        Path file = write(UTC, sheet("Data", column("s", ColumnType.STRING), column("i", ColumnType.INTEGER),
                column("d", ColumnType.DECIMAL), column("p", ColumnType.PERCENT), column("b", ColumnType.BOOLEAN),
                column("n", ColumnType.STRING)),
                new Object[] {"text", 42L, new BigDecimal("-3.25"), 87.5d, true, null});
        List<Row> rows = rows(file, 0);
        assertThat(rows).hasSize(2);
        Row header = rows.get(0);
        assertThat(header.getCellAsString(0)).contains("S");
        Row row = rows.get(1);
        assertThat(row.getCell(0).getType()).isEqualTo(CellType.STRING);
        assertThat(row.getCellAsString(0)).contains("text");
        assertThat(row.getCell(1).getType()).isEqualTo(CellType.NUMBER);
        assertThat(row.getCellAsNumber(1).orElseThrow()).isEqualByComparingTo("42");
        assertThat(row.getCellAsNumber(2).orElseThrow()).isEqualByComparingTo("-3.25");
        assertThat(row.getCellAsNumber(3).orElseThrow()).isEqualByComparingTo("87.5");
        assertThat(row.getCell(4).getType()).isEqualTo(CellType.BOOLEAN);
        assertThat(row.getCellAsBoolean(4)).contains(true);
        assertThat(row.getCellAsString(5)).isEmpty();
        String styles = entry(file, "xl/styles.xml");
        assertThat(styles).contains("formatCode=\"0.00####\"").contains("formatCode=\"0.00&quot;%&quot;\"");
    }

    @Test
    void headerIsBoldFrozenAndFiltered() throws IOException {
        Path file = write(UTC, sheet("Data", column("a", ColumnType.STRING), column("b", ColumnType.STRING)),
                new Object[] {"x", "y"}, new Object[] {"z", "w"});
        String xml = entry(file, "xl/worksheets/sheet1.xml");
        assertThat(xml).contains("state=\"frozen\"").contains("ySplit=\"1\"").contains("topLeftCell=\"A2\"");
        assertThat(xml).containsPattern("<autoFilter ref=\"A1:B3\"");
        Matcher header = Pattern.compile("<c r=\"A1\"[^>]*s=\"(\\d+)\"").matcher(xml);
        assertThat(header.find()).isTrue();
        Matcher body = Pattern.compile("<c r=\"A2\"([^>]*)>").matcher(xml);
        assertThat(body.find()).isTrue();
        assertThat(body.group(1)).doesNotContain(" s=");
        String styles = entry(file, "xl/styles.xml");
        String fonts = styles.substring(styles.indexOf("<fonts"), styles.indexOf("</fonts>"));
        String xfs = styles.substring(styles.indexOf("<cellXfs"), styles.indexOf("</cellXfs>"));
        String xf = xfs.split("<xf ")[1 + Integer.parseInt(header.group(1))];
        int fontId = Integer.parseInt(xf.replaceAll("(?s).*fontId=\"(\\d+)\".*", "$1"));
        assertThat(fonts.split("<font>|<font/>")[1 + fontId]).contains("<b");
    }

    @Test
    void settingsTurnFreezeAndFilterOff() throws IOException {
        Path file = write(new Options(ZoneOffset.UTC, false, false, 31), sheet("Data", column("a", ColumnType.STRING)),
                new Object[] {"x"});
        String xml = entry(file, "xl/worksheets/sheet1.xml");
        assertThat(xml).doesNotContain("state=\"frozen\"").doesNotContain("<autoFilter");
    }

    @Test
    void textThatLooksLikeAFormulaStaysText() throws IOException {
        Path file = write(UTC, sheet("Data", column("a", ColumnType.STRING)),
                new Object[] {"=1+1"}, new Object[] {"+SUM(A1)"}, new Object[] {"@x"}, new Object[] {"-1"});
        String xml = entry(file, "xl/worksheets/sheet1.xml");
        assertThat(xml).doesNotContain("<f>").doesNotContain("<f ");
        List<Row> rows = rows(file, 0);
        for (int i = 1; i <= 4; i++) {
            assertThat(rows.get(i).getCell(0).getType()).isEqualTo(CellType.STRING);
        }
        assertThat(rows.get(1).getCellAsString(0)).contains("=1+1");
        assertThat(rows.get(4).getCellAsString(0)).contains("-1");
    }

    @Test
    void illegalCharactersAreStripped() throws IOException {
        Path file = write(UTC, sheet("Data", new Column("a\u0001", "H\u0000d", ColumnType.STRING, null)),
                new Object[] {"a\u0001b\u000Bc\uFFFEd\nline\t\uD83D\uDE00"});
        List<Row> rows = rows(file, 0);
        assertThat(rows.get(0).getCellAsString(0)).contains("Hd");
        assertThat(rows.get(1).getCellAsString(0)).contains("abcd\nline\t\uD83D\uDE00");
    }

    @Test
    void datesAreRealExcelDatesInTheRunZone() throws IOException {
        Instant instant = Instant.parse("2026-03-31T22:30:00Z");
        Options kolkata = new Options(ZoneId.of("Asia/Kolkata"), true, true, 31);
        Path file = write(kolkata, sheet("Data", column("d", ColumnType.DATE), column("t", ColumnType.DATETIME),
                column("e", ColumnType.DATE), new Column("f", "F", ColumnType.DATE, "dd/mm/yyyy")),
                new Object[] {LocalDate.of(2026, 4, 1), instant, instant, LocalDate.of(2026, 4, 1)});
        Row row = rows(file, 0).get(1);
        assertThat(row.getCell(0).getType()).isEqualTo(CellType.NUMBER);
        assertThat(row.getCellAsDate(0).orElseThrow()).isEqualTo(LocalDateTime.of(2026, 4, 1, 0, 0));
        assertThat(row.getCellAsDate(1).orElseThrow()).isEqualTo(LocalDateTime.of(2026, 4, 1, 4, 0));
        assertThat(row.getCellAsDate(2).orElseThrow()).isEqualTo(LocalDateTime.of(2026, 4, 1, 0, 0));
        assertThat(entry(file, "xl/styles.xml")).contains("formatCode=\"yyyy-mm-dd\"")
                .contains("formatCode=\"yyyy-mm-dd hh:mm:ss\"").contains("formatCode=\"dd/mm/yyyy\"");
    }

    @Test
    void columnsAreWideEnoughForTheirFirstRows() throws IOException {
        Path file = write(UTC, sheet("Data", column("a", ColumnType.STRING), column("t", ColumnType.DATETIME),
                column("n", ColumnType.INTEGER), column("l", ColumnType.STRING)),
                new Object[] {"x".repeat(30), null, 1, "y".repeat(500)}, new Object[] {"x", null, 2, "y"});
        Matcher widths = Pattern.compile("<col [^>]*width=\"(\\d+)").matcher(entry(file, "xl/worksheets/sheet1.xml"));
        assertThat(widths.results().map(w -> Integer.parseInt(w.group(1)))).containsExactly(32, 20, 12, 50);
    }

    @Test
    void sheetNamesAreSafeAndUnique() {
        HashSet<String> taken = new HashSet<>();
        assertThat(XlsxWriter.sheetName("a[b]:c*d?e/f\\g", 31, taken)).isEqualTo("a_b__c_d_e_f_g");
        assertThat(XlsxWriter.sheetName("", 31, taken)).isEqualTo("Sheet");
        assertThat(XlsxWriter.sheetName(null, 31, taken)).isEqualTo("Sheet (2)");
        assertThat(XlsxWriter.sheetName("  ", 31, taken)).isEqualTo("Sheet (3)");
        assertThat(XlsxWriter.sheetName("'quoted'", 31, taken)).isEqualTo("quoted");
        assertThat(XlsxWriter.sheetName("QUOTED", 31, taken)).isEqualTo("QUOTED (2)");
        String longName = "x".repeat(40);
        String first = XlsxWriter.sheetName(longName, 31, taken);
        String second = XlsxWriter.sheetName(longName, 31, taken);
        assertThat(first).hasSize(31);
        assertThat(second).hasSize(31).endsWith(" (2)").isNotEqualTo(first);
        assertThat(XlsxWriter.sheetName(longName, 10, new HashSet<>())).hasSize(10);
    }

    @Test
    void quotesAtTheEdgesAfterCuttingAreRemoved() {
        HashSet<String> taken = new HashSet<>();
        String first = XlsxWriter.sheetName("A".repeat(30) + "'s district", 31, taken);
        assertThat(first).isEqualTo("A".repeat(30));
        String second = XlsxWriter.sheetName("A".repeat(30) + "'s district", 31, taken);
        assertThat(second).isEqualTo("A".repeat(27) + " (2)");
        assertThat(XlsxWriter.sheetName("'" + "'" + "'", 31, new HashSet<>())).isEqualTo("Sheet");
    }

    @Test
    void smallSheetNameLimitsNeitherCrashNorOvershootTheClampedLimit() {
        for (int configured : new int[] {4, 0, -1}) {
            Options options = Options.of(ZoneOffset.UTC, new org.egov.hcm.report.core.config.TemplateCatalog.Excel(true, true, configured));
            assertThat(options.maxSheetNameLength()).isEqualTo(10);
            HashSet<String> taken = new HashSet<>();
            String a = XlsxWriter.sheetName("Duplicate name", options.maxSheetNameLength(), taken);
            String b = XlsxWriter.sheetName("Duplicate name", options.maxSheetNameLength(), taken);
            assertThat(a).hasSizeLessThanOrEqualTo(10);
            assertThat(b).hasSizeLessThanOrEqualTo(10).isNotEqualTo(a);
        }
        for (int raw : new int[] {4, 0, -1}) {
            HashSet<String> taken = new HashSet<>();
            XlsxWriter.sheetName("dup", raw, taken);
            assertThat(XlsxWriter.sheetName("dup", raw, taken)).isNotEmpty();
        }
        assertThat(Options.of(ZoneOffset.UTC, new org.egov.hcm.report.core.config.TemplateCatalog.Excel(true, true, 99)).maxSheetNameLength()).isEqualTo(31);
    }

    @Test
    void threeSheetsInOneWorkbook() throws IOException {
        Path file = dir.resolve("three.xlsx");
        Part part = writer.open(file, UTC);
        for (int s = 1; s <= 3; s++) {
            part.beginSheet(sheet(s == 3 ? "Data" : "Data/Part", column("a", ColumnType.INTEGER)));
            for (int i = 0; i < s; i++) {
                part.row(new Object[] {(long) i});
            }
            part.endSheet();
        }
        part.close();
        assertThat(part.facts()).isEqualTo(new Facts(6, 3, Files.size(file)));
        try (ReadableWorkbook book = new ReadableWorkbook(file.toFile())) {
            List<Sheet> sheets = book.getSheets().toList();
            assertThat(sheets).extracting(Sheet::getName).containsExactly("Data_Part", "Data_Part (2)", "Data");
            assertThat(sheets.get(2).read()).hasSize(4);
        }
    }

    @Test
    void zeroRowsStillMakeAValidWorkbook() throws IOException {
        Path file = write(UTC, sheet("Data", column("a", ColumnType.STRING), column("b", ColumnType.STRING)));
        List<Row> rows = rows(file, 0);
        assertThat(rows).hasSize(1);
        assertThat(entry(file, "xl/worksheets/sheet1.xml")).containsPattern("<autoFilter ref=\"A1:B1\"");
    }

    @Test
    void misuseIsRejected() {
        Part part = writer.open(dir.resolve("m.xlsx"), UTC);
        assertThatThrownBy(() -> part.row(new Object[] {"x"})).isInstanceOf(IllegalStateException.class);
        part.beginSheet(sheet("a", column("a", ColumnType.STRING)));
        assertThatThrownBy(() -> part.row(new Object[] {"x", "y"})).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> part.beginSheet(sheet("b", column("a", ColumnType.STRING)))).isInstanceOf(IllegalStateException.class);
        part.close();
        assertThat(part.facts().sheets()).isEqualTo(1);
    }

    @Test
    void largeSheetDoesNotGrowHeap() throws IOException {
        Path file = dir.resolve("big.xlsx");
        int total = 300_000;
        long first = 0;
        long last = 0;
        try (Part part = writer.open(file, UTC)) {
            part.beginSheet(sheet("Big", column("a", ColumnType.STRING), column("b", ColumnType.INTEGER), column("c", ColumnType.DECIMAL)));
            for (int i = 1; i <= total; i++) {
                part.row(new Object[] {"row-" + i + "-" + "x".repeat(60), (long) i, i / 7.0});
                if (i == 50_000) {
                    first = HeapProbe.usedAfterGc();
                } else if (i == 290_000) {
                    last = HeapProbe.usedAfterGc();
                }
            }
            part.endSheet();
        }
        assertThat(last - first).isLessThan(16L << 20);
        try (ReadableWorkbook book = new ReadableWorkbook(file.toFile())) {
            assertThat(book.getSheet(0).orElseThrow().openStream().count()).isEqualTo(total + 1L);
        }
    }
}
