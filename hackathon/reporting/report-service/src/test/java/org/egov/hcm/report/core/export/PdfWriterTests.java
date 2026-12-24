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
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;
import java.util.stream.IntStream;
import org.egov.hcm.report.core.export.ReportWriter.Column;
import org.egov.hcm.report.core.export.ReportWriter.Facts;
import org.egov.hcm.report.core.export.ReportWriter.Options;
import org.egov.hcm.report.core.export.ReportWriter.Part;
import org.egov.hcm.report.core.export.ReportWriter.Sheet;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ColumnType;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.openpdf.text.pdf.PdfReader;
import org.openpdf.text.pdf.parser.PdfTextExtractor;

class PdfWriterTests {

    private static final Options UTC = new Options(ZoneOffset.UTC, true, true, 31);
    private static final List<Column> ID = List.of(column("id", ColumnType.INTEGER));

    @TempDir
    Path dir;

    private final PdfWriter writer = new PdfWriter();

    static Column column(String code, ColumnType type) {
        return new Column(code, code.toUpperCase(), type, null);
    }

    private Path write(Options options, String name, List<Column> columns, List<Object[]> rows) {
        Path file = dir.resolve("out.pdf");
        try (Part part = writer.open(file, options)) {
            part.beginSheet(new Sheet("s", name, columns));
            rows.forEach(part::row);
            part.endSheet();
        }
        return file;
    }

    private static List<String> pages(Path file) throws IOException {
        try (PdfReader pdf = new PdfReader(file.toString())) {
            List<String> pages = new ArrayList<>();
            for (int i = 1; i <= pdf.getNumberOfPages(); i++) {
                pages.add(new PdfTextExtractor(pdf).getTextFromPage(i).replaceAll("\\s+", " ").trim());
            }
            return pages;
        }
    }

    private String text(List<Column> columns, Object[]... rows) throws IOException {
        return String.join(" ", pages(write(UTC, "Data", columns, Arrays.asList(rows))));
    }

    private static List<Object[]> ids(int count) {
        return IntStream.rangeClosed(1, count).mapToObj(i -> new Object[] {100_000 + i}).toList();
    }

    static IntStream counts() {
        return IntStream.concat(IntStream.rangeClosed(1, 90), IntStream.of(99, 100, 101, 200, 1000));
    }

    @ParameterizedTest
    @MethodSource("counts")
    void everyPageHasTheHeaderAndItsNumberAndEveryRowIsPrintedOnce(int count) throws IOException {
        List<String> pages = pages(write(UTC, "Stock summary", ID, ids(count)));
        assertThat(pages.getFirst()).startsWith("Stock summary ID 100001");
        List<String> values = new ArrayList<>();
        for (int i = 0; i < pages.size(); i++) {
            List<String> words = List.of(pages.get(i).split(" "));
            assertThat(words).filteredOn("ID"::equals).hasSize(1);
            assertThat(words).contains(String.valueOf(i + 1));
            words.stream().filter(w -> w.length() == 6 && w.startsWith("10")).forEach(values::add);
        }
        assertThat(values).containsExactlyElementsOf(ids(count).stream().map(r -> r[0].toString()).toList());
        if (count == 1000) {
            assertThat(pages).hasSizeGreaterThan(5);
            assertThat(pages.get(1)).startsWith("ID ").doesNotContain("Stock summary");
        }
    }

    @ParameterizedTest
    @ValueSource(longs = {1, 2, 3, 4, 5, 6, 7, 8})
    void rowsOfAnyHeightKeepTheHeaderOnEveryPage(long seed) throws IOException {
        Random random = new Random(seed);
        List<Object[]> rows = IntStream.range(0, 1500)
                .mapToObj(i -> new Object[] {100_000 + i, "line" + "\nline".repeat(random.nextInt(6))}).toList();
        List<String> pages = pages(write(UTC, "Data", List.of(ID.getFirst(), column("s", ColumnType.STRING)), rows));
        assertThat(pages.subList(1, pages.size())).allSatisfy(page -> assertThat(page).startsWith("ID S 1"));
        assertThat(String.join(" ", pages).split("\\b10\\d{4}\\b", -1)).hasSize(1501);
    }

    @Test
    void accentsPrintAndOtherScriptsShowAPlaceholder() throws IOException {
        List<Column> columns = List.of(new Column("a", "Região", ColumnType.STRING, null), column("b", ColumnType.STRING));
        String text = text(columns, new Object[] {"Zambézia ção Ñ", "Équipe d’été œuvre €"},
                new Object[] {"Ne\u0301e", "Ẹ̀kọ́ ŋ ɓ"}, new Object[] {"नम", "ab\u200Bc א"});
        assertThat(text).contains("Região", "Zambézia ção Ñ", "Équipe d’été œuvre €", "Née", "kọ́ ŋ ɓ", "□□", "abc □")
                .doesNotContain("א");
    }

    @Test
    void valuesAreFormattedAsInCsvWithoutAFormulaGuard() throws IOException {
        List<Column> columns = List.of(column("n", ColumnType.DECIMAL), column("s", ColumnType.STRING),
                new Column("p", "P", ColumnType.PERCENT, "0.0"), column("d", ColumnType.DATE),
                new Column("t", "T", ColumnType.DATETIME, "dd/MM/yyyy HH:mm"), column("b", ColumnType.BOOLEAN));
        Instant instant = Instant.parse("2026-03-31T22:30:00Z");
        Path file = write(new Options(ZoneId.of("Asia/Kolkata"), true, true, 31), "Data", columns, List.of(
                new Object[] {new BigDecimal("-2.50"), "=1+1", 12.34d, instant, instant, true},
                new Object[] {-5L, "+x", null, LocalDate.of(2026, 5, 2), null, null},
                new Object[] {Double.NaN, "-y", null, null, null, false},
                new Object[] {null, "@z", null, null, null, null}));
        assertThat(pages(file)).containsExactly("Data N S P D T B -2.50 =1+1 12.3 2026-04-01 01/04/2026 04:00true "
                + "-5 +x 2026-05-02 -y false @z 1");
    }

    @Test
    void aWideTableGetsAWiderPageAndKeepsEveryValue() throws IOException {
        List<Column> columns = IntStream.range(0, 60).mapToObj(i -> column("c" + (100 + i), ColumnType.INTEGER)).toList();
        Path file = write(UTC, "Wide", columns, List.<Object[]>of(IntStream.range(0, 60).mapToObj(i -> (Object) (5000 + i)).toArray()));
        assertThat(pages(file)).singleElement().satisfies(text -> IntStream.range(0, 60)
                .forEach(i -> assertThat(text).contains("C" + (100 + i), String.valueOf(5000 + i))));
        try (PdfReader pdf = new PdfReader(file.toString())) {
            assertThat(pdf.getPageSize(1).getWidth()).isGreaterThan(842).isGreaterThan(pdf.getPageSize(1).getHeight());
        }
        try (PdfReader pdf = new PdfReader(write(UTC, "Narrow", ID, ids(1)).toString())) {
            assertThat(pdf.getPageSize(1).getWidth()).isEqualTo(842f);
            assertThat(pdf.getPageSize(1).getHeight()).isEqualTo(595f);
        }
    }

    @Test
    void longTextWrapsAndContinuesOnTheNextPage() throws IOException {
        String words = String.join(" ", IntStream.range(0, 3000).mapToObj(i -> "w" + (10_000 + i)).toList());
        List<String> pages = pages(write(UTC, "Long", List.of(column("a", ColumnType.STRING), column("b", ColumnType.STRING)),
                List.of(new Object[] {words, "x".repeat(400)}, new Object[] {"after", null})));
        String text = String.join(" ", pages);
        assertThat(pages).hasSizeGreaterThan(1);
        assertThat(text).contains("w10000", "w11500", "w12999", "after");
        assertThat(text.chars().filter(c -> c == 'x').count()).isEqualTo(400);
    }

    @Test
    void anEmptyReportIsAValidFileWithItsHeader() throws IOException {
        Path file = dir.resolve("empty.pdf");
        Part part = writer.open(file, UTC);
        part.beginSheet(new Sheet("s", "Nothing", ID));
        part.endSheet();
        part.close();
        part.close();
        assertThat(part.facts()).isEqualTo(new Facts(0, 1, Files.size(file)));
        assertThat(pages(file)).containsExactly("Nothing ID 1");
    }

    @Test
    void theNotesStandUnderTheTitleOnTheFirstPageOnly() throws IOException {
        Path file = dir.resolve("notes.pdf");
        try (Part part = writer.open(file, UTC)) {
            part.beginSheet(new Sheet("s", "Stock", ID, List.of("Campaign: Região 1", "Coverage ≥ 80")));
            ids(200).forEach(part::row);
            part.endSheet();
        }
        List<String> pages = pages(file);
        assertThat(pages.getFirst()).startsWith("Stock Campaign: Região 1 Coverage ≥ 80 ID 100001");
        assertThat(pages.get(1)).startsWith("ID ").doesNotContain("Campaign");
    }

    @Test
    void notesLongerThanAPageKeepTheTableWhole() throws IOException {
        Path file = dir.resolve("long-notes.pdf");
        try (Part part = writer.open(file, UTC)) {
            part.beginSheet(new Sheet("s", "Stock", ID, List.of("BND_SYNTHETIC ".repeat(1500))));
            ids(150).forEach(part::row);
            part.endSheet();
        }
        assertThat(String.join(" ", pages(file)).split("\\b10\\d{4}\\b", -1)).hasSize(151);
    }

    @Test
    void theFileNamesNoUserHostOrPath() throws IOException {
        Path file = write(UTC, "Data", ID, ids(1));
        try (PdfReader pdf = new PdfReader(file.toString())) {
            assertThat(pdf.getInfo()).containsOnlyKeys("Title", "Producer", "CreationDate").containsEntry("Title", "Data");
            assertThat(pdf.getInfo().get("Producer")).startsWith("OpenPDF");
        }
        assertThat(new String(Files.readAllBytes(file), StandardCharsets.ISO_8859_1)).doesNotContain(dir.toString(), "font-fallback");
    }

    @Test
    void misuseIsRejected() {
        assertThat(writer.maxSheets()).isEqualTo(1);
        assertThat(writer.compressible()).isFalse();
        Part part = writer.open(dir.resolve("m.pdf"), UTC);
        assertThatThrownBy(() -> part.row(new Object[] {1})).isInstanceOf(IllegalStateException.class);
        part.beginSheet(new Sheet("s", "S", ID));
        assertThatThrownBy(() -> part.row(new Object[] {1, 2})).isInstanceOf(IllegalArgumentException.class);
        part.endSheet();
        assertThatThrownBy(() -> part.beginSheet(new Sheet("t", "T", ID))).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(part::facts).isInstanceOf(IllegalStateException.class);
        part.close();
    }

    @Test
    void aPartClosedHalfwayHasNoFacts() {
        Part part = writer.open(dir.resolve("half.pdf"), UTC);
        part.beginSheet(new Sheet("s", "S", ID));
        ids(150).forEach(part::row);
        part.close();
        assertThatThrownBy(part::facts).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void aMissingDirectoryIsANeutralFailure() {
        assertFailure(() -> writer.open(dir.resolve("no-such-dir").resolve("secret-name.pdf"), UTC));
    }

    @Test
    @EnabledOnOs(OS.LINUX)
    void aFullDiskIsANeutralFailure() {
        Part part = writer.open(Path.of("/dev/full"), UTC);
        part.beginSheet(new Sheet("s", "S", ID));
        assertFailure(() -> {
            ids(5000).forEach(part::row);
            part.endSheet();
        });
        part.close();
    }

    private static void assertFailure(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ReportException.class, e -> {
            assertThat(e.code()).isEqualTo(ErrorCode.EXPORT_FAILED);
            assertThat(e.getMessage() + e.description() + e.params()).doesNotContain("secret-name", "/dev");
        });
    }

    @Test
    void aLongTableDoesNotGrowTheHeap() throws IOException {
        Path file = dir.resolve("big.pdf");
        long first = 0;
        long last = 0;
        try (Part part = writer.open(file, UTC)) {
            part.beginSheet(new Sheet("s", "S", List.of(column("a", ColumnType.STRING), column("b", ColumnType.INTEGER))));
            for (int i = 1; i <= 60_000; i++) {
                part.row(new Object[] {"Synthetic place name " + i, i});
                if (i == 10_050) {
                    first = HeapProbe.usedAfterGc();
                } else if (i == 50_050) {
                    last = HeapProbe.usedAfterGc();
                }
            }
            part.endSheet();
        }
        assertThat(last - first).isLessThan(8L << 20);
    }
}
