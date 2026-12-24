package org.egov.hcm.report.core.export;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.List;
import org.egov.hcm.report.core.export.ReportWriter.Column;
import org.egov.hcm.report.core.export.ReportWriter.Facts;
import org.egov.hcm.report.core.export.ReportWriter.Options;
import org.egov.hcm.report.core.export.ReportWriter.Part;
import org.egov.hcm.report.core.export.ReportWriter.Sheet;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ColumnType;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class CsvWriterTests {

    private static final Options UTC = new Options(ZoneOffset.UTC, true, true, 31);
    private static final byte[] BOM = {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF};

    @TempDir
    Path dir;

    private final CsvWriter writer = new CsvWriter();

    static Column column(String code, ColumnType type) {
        return new Column(code, code.toUpperCase(), type, null);
    }

    private String write(Options options, List<Column> columns, Object[]... rows) throws IOException {
        Path file = dir.resolve("out.csv");
        try (Part part = writer.open(file, options)) {
            part.beginSheet(new Sheet("s", "S", columns));
            for (Object[] row : rows) {
                part.row(row);
            }
            part.endSheet();
        }
        byte[] bytes = Files.readAllBytes(file);
        assertThat(bytes).startsWith(BOM);
        return new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
    }

    @Test
    void headerRowsAndLineEnding() throws IOException {
        String text = write(UTC, List.of(column("a", ColumnType.STRING), column("b", ColumnType.INTEGER)),
                new Object[] {"x", 1L}, new Object[] {"y", 2});
        assertThat(text).isEqualTo("A,B\r\nx,1\r\ny,2\r\n");
    }

    @Test
    void quotingEdgeCasesAndUnicode() throws IOException {
        String text = write(UTC, List.of(column("a", ColumnType.STRING), column("b", ColumnType.STRING)),
                new Object[] {"a,b", "say \"hi\""},
                new Object[] {"line1\nline2", "cr\rx"},
                new Object[] {"नमस्ते", "日本語 é"});
        assertThat(text).isEqualTo("A,B\r\n\"a,b\",\"say \"\"hi\"\"\"\r\n\"line1\nline2\",\"cr\rx\"\r\nनमस्ते,日本語 é\r\n");
    }

    @Test
    void formulaGuardOnlyOnStrings() throws IOException {
        String text = write(UTC, List.of(column("a", ColumnType.STRING), column("n", ColumnType.DECIMAL)),
                new Object[] {"=1+1", -5L}, new Object[] {"+x", new BigDecimal("-2.50")}, new Object[] {"-y", -0.5d},
                new Object[] {"@z", -3}, new Object[] {"\tt", 1}, new Object[] {"\rr", 1}, new Object[] {"ok-", 1});
        assertThat(text).isEqualTo("A,N\r\n'=1+1,-5\r\n'+x,-2.50\r\n'-y,-0.5\r\n'@z,-3\r\n'\tt,1\r\n\"'\rr\",1\r\nok-,1\r\n");
    }

    @Test
    void headerLabelsAreGuardedToo() throws IOException {
        String text = write(UTC, List.of(new Column("a", "=HYPERLINK(\"http://x\",\"y\")", ColumnType.STRING, null),
                new Column("b", "@b", ColumnType.STRING, null), new Column("c", "ok", ColumnType.STRING, null)));
        assertThat(text).isEqualTo("\"'=HYPERLINK(\"\"http://x\"\",\"\"y\"\")\",'@b,ok\r\n");
    }

    @Test
    void nullsAreEmptyAndBooleansAreWords() throws IOException {
        String text = write(UTC, List.of(column("a", ColumnType.STRING), column("b", ColumnType.BOOLEAN), column("c", ColumnType.DATE)),
                new Object[] {null, true, null}, new Object[] {"", false, null});
        assertThat(text).isEqualTo("A,B,C\r\n,true,\r\n,false,\r\n");
    }

    @Test
    void datesRenderInTheRunZone() throws IOException {
        Instant instant = Instant.parse("2026-03-31T22:30:00Z");
        Options kolkata = new Options(ZoneId.of("Asia/Kolkata"), true, true, 31);
        List<Column> columns = List.of(column("d", ColumnType.DATE), column("t", ColumnType.DATETIME), column("e", ColumnType.DATE),
                new Column("f", "F", ColumnType.DATETIME, "dd/MM/yyyy HH:mm"));
        String text = write(kolkata, columns,
                new Object[] {LocalDate.of(2026, 4, 1), instant, instant, instant});
        assertThat(text).isEqualTo("D,T,E,F\r\n2026-04-01,2026-04-01T04:00:00+05:30,2026-04-01,01/04/2026 04:00\r\n");
        String zoned = write(UTC, List.of(column("t", ColumnType.DATETIME)),
                new Object[] {ZonedDateTime.of(2026, 4, 1, 4, 0, 0, 0, ZoneId.of("Asia/Kolkata"))});
        assertThat(zoned).isEqualTo("T\r\n2026-03-31T22:30:00Z\r\n");
    }

    @Test
    void numberFormatAndNonFiniteDoubles() throws IOException {
        List<Column> columns = List.of(new Column("c", "C", ColumnType.INTEGER, "00"), column("d", ColumnType.DECIMAL),
                new Column("p", "P", ColumnType.PERCENT, "0.0"));
        String text = write(UTC, columns, new Object[] {7, Double.NaN, 12.34d}, new Object[] {12L, 1.0E10, new BigDecimal("99.95")});
        assertThat(text).isEqualTo("C,D,P\r\n07,,12.3\r\n12,10000000000,100.0\r\n");
    }

    @Test
    void percentagesHaveTwoDecimalsAndCoordinatesKeepTheirs() throws IOException {
        String text = write(UTC, List.of(column("p", ColumnType.PERCENT), column("lat", ColumnType.DECIMAL)),
                new Object[] {66.66666666666667d, 1.234567d}, new Object[] {new BigDecimal("0.125"), new BigDecimal("-1.2345678")},
                new Object[] {100, null});
        assertThat(text).isEqualTo("P,LAT\r\n66.67,1.234567\r\n0.13,-1.2345678\r\n100.00,\r\n");
    }

    @Test
    void factsAndZeroRows() throws IOException {
        Path file = dir.resolve("z.csv");
        Part part = writer.open(file, UTC);
        part.beginSheet(new Sheet("s", "S", List.of(column("a", ColumnType.STRING))));
        part.endSheet();
        part.close();
        part.close();
        Facts facts = part.facts();
        assertThat(facts).isEqualTo(new Facts(0, 1, Files.size(file)));
        assertThat(Files.readString(file, StandardCharsets.UTF_8)).isEqualTo("\uFEFFA\r\n");
    }

    @Test
    void secondSheetAndMisuseAreRejected() {
        Part part = writer.open(dir.resolve("m.csv"), UTC);
        Sheet sheet = new Sheet("s", "S", List.of(column("a", ColumnType.STRING)));
        assertThatThrownBy(() -> part.row(new Object[] {"x"})).isInstanceOf(IllegalStateException.class);
        part.beginSheet(sheet);
        assertThatThrownBy(() -> part.row(new Object[] {"x", "y"})).isInstanceOf(IllegalArgumentException.class);
        part.endSheet();
        assertThatThrownBy(() -> part.beginSheet(sheet)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(part::facts).isInstanceOf(IllegalStateException.class);
        part.close();
    }

    @Test
    void ioFailureIsNeutral() {
        Path missing = dir.resolve("no-such-dir").resolve("secret-name.csv");
        assertThatThrownBy(() -> writer.open(missing, UTC)).isInstanceOfSatisfying(ReportException.class, e -> {
            assertThat(e.code()).isEqualTo(ErrorCode.EXPORT_FAILED);
            assertThat(e.getMessage() + e.description() + e.params()).doesNotContain("secret-name");
        });
    }

    @Test
    void largeStreamDoesNotGrowHeap() throws IOException {
        Path file = dir.resolve("big.csv");
        String filler = "x".repeat(300);
        int total = 200_000;
        long first = 0;
        long last = 0;
        try (Part part = writer.open(file, UTC)) {
            part.beginSheet(new Sheet("s", "S", List.of(column("a", ColumnType.STRING), column("b", ColumnType.INTEGER))));
            for (int i = 1; i <= total; i++) {
                part.row(new Object[] {filler + i, (long) i});
                if (i == 50_000) {
                    first = HeapProbe.usedAfterGc();
                } else if (i == 190_000) {
                    last = HeapProbe.usedAfterGc();
                }
            }
            part.endSheet();
        }
        assertThat(last - first).isLessThan(8L << 20);
        assertThat(Files.size(file)).isGreaterThan(total * 300L);
    }
}
