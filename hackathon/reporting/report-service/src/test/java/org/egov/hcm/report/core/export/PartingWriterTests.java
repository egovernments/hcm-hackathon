package org.egov.hcm.report.core.export;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.dhatim.fastexcel.reader.ReadableWorkbook;
import org.dhatim.fastexcel.reader.Row;
import org.dhatim.fastexcel.reader.Sheet;
import org.egov.hcm.report.core.config.TemplateCatalog.RowLimit;
import org.egov.hcm.report.core.config.TemplateCatalog.RowScope;
import org.egov.hcm.report.core.export.OutputPlanner.SheetEstimate;
import org.egov.hcm.report.core.export.PartingWriter.Finished;
import org.egov.hcm.report.core.export.ReportWriter.Column;
import org.egov.hcm.report.core.export.ReportWriter.Options;
import org.egov.hcm.report.model.ColumnType;
import org.egov.hcm.report.model.FilePlan;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.openpdf.text.pdf.PdfReader;
import org.openpdf.text.pdf.parser.PdfTextExtractor;

class PartingWriterTests {

    private static final int LIMIT = 5;
    private static final int MAX_SHEETS = 3;
    private static final Options OPTIONS = new Options(ZoneOffset.UTC, true, true, 31);
    private static final List<Column> COLUMNS = List.of(new Column("id", "ID", ColumnType.INTEGER, null));

    @TempDir
    Path dir;

    private final OutputPlanner planner = new OutputPlanner(new ExportSettings(Map.of("default", 10.0), MAX_SHEETS, Path.of("tmp")),
            new ReportWriters(List.of(new CsvWriter(), new XlsxWriter(), new PdfWriter())));

    static Stream<Arguments> cases() {
        List<Long> sizes = List.of(0L, 1L, LIMIT - 1L, (long) LIMIT, LIMIT + 1L, 3L * LIMIT + 7);
        List<Arguments> all = new ArrayList<>();
        for (String format : List.of("CSV", "XLSX", "PDF")) {
            for (RowScope per : RowScope.values()) {
                for (long n : sizes) {
                    all.add(Arguments.of(format, per, List.of(n)));
                }
                all.add(Arguments.of(format, per, List.of(0L, LIMIT + 1L, 3L * LIMIT + 7, (long) LIMIT, 2L)));
                all.add(Arguments.of(format, per, List.of(3L * LIMIT + 7, 3L * LIMIT + 7, 1L)));
            }
        }
        return all.stream();
    }

    private ReportWriter writerFor(String format) {
        return switch (format) {
            case "CSV" -> new CsvWriter();
            case "PDF" -> new PdfWriter();
            default -> new XlsxWriter();
        };
    }

    private RowLimit limitFor(RowScope per) {
        return new RowLimit(LIMIT, per);
    }

    private List<Finished> run(String format, List<Long> sheetRows) {
        return run(format, format.equals("CSV") ? RowScope.FILE : RowScope.SHEET, sheetRows);
    }

    private List<Finished> run(String format, RowScope per, List<Long> sheetRows) {
        List<Finished> finished = new ArrayList<>();
        PartingWriter parting = new PartingWriter(writerFor(format), OPTIONS, limitFor(per), MAX_SHEETS,
                FileNames.of("{templateCode}_{campaign}", Map.of("templateCode", "T", "campaign", "C1"), sheetRows.size() > 1),
                dir, finished::add);
        long id = 0;
        for (int s = 0; s < sheetRows.size(); s++) {
            parting.beginSheet(new ReportWriter.Sheet("s" + s, "Sheet" + s, COLUMNS));
            for (long i = 0; i < sheetRows.get(s); i++) {
                parting.row(new Object[] {++id});
            }
            parting.endSheet();
        }
        parting.close();
        return finished;
    }

    @ParameterizedTest(name = "{0} per {1} {2}")
    @MethodSource("cases")
    void plannedPartsAndSheetsEqualWhatIsWritten(String format, RowScope per, List<Long> sheetRows) throws IOException {
        List<SheetEstimate> estimates = sheetRows.stream().map(n -> new SheetEstimate(n, COLUMNS.size())).toList();
        FilePlan plan = planner.plan(format, estimates, limitFor(per), true);
        List<Finished> finished = run(format, per, sheetRows);

        assertThat(finished).hasSize(plan.getParts());
        assertThat(finished).extracting(Finished::part).containsExactlyElementsOf(java.util.stream.IntStream.rangeClosed(1, finished.size()).boxed().toList());
        assertThat(finished.stream().mapToLong(f -> f.facts().rows()).sum()).isEqualTo(sheetRows.stream().mapToLong(Long::longValue).sum());
        assertThat(new HashSet<>(finished.stream().map(Finished::fileName).toList())).hasSameSizeAs(finished);
        assertThat(plan.getZipped()).isEqualTo(finished.size() > 1);
        long ids = 0;
        int sheets = 0;
        for (Finished f : finished) {
            assertThat(f.facts().bytes()).isEqualTo(Files.size(f.file())).isPositive();
            if (format.equals("CSV")) {
                assertThat(f.facts().sheets()).isEqualTo(1);
                List<String> lines = Files.readAllLines(f.file(), StandardCharsets.UTF_8);
                assertThat(lines.get(0)).isEqualTo("\uFEFFID");
                assertThat(lines.size() - 1).isLessThanOrEqualTo(LIMIT).isEqualTo((int) f.facts().rows());
                for (String line : lines.subList(1, lines.size())) {
                    assertThat(Long.parseLong(line)).isEqualTo(++ids);
                }
                sheets += 1;
            } else if (format.equals("PDF")) {
                assertThat(f.facts().sheets()).isEqualTo(1);
                assertThat(f.fileName()).endsWith(".pdf");
                try (PdfReader pdf = new PdfReader(f.file().toString())) {
                    List<String> words = List.of(new PdfTextExtractor(pdf).getTextFromPage(1).trim().split("\\s+"));
                    List<String> expected = new ArrayList<>(List.of("ID"));
                    for (long i = 0; i < f.facts().rows(); i++) {
                        expected.add(String.valueOf(++ids));
                    }
                    assertThat(words).containsSubsequence(expected);
                }
                sheets += 1;
            } else {
                assertThat(f.facts().sheets()).isLessThanOrEqualTo(MAX_SHEETS);
                try (ReadableWorkbook book = new ReadableWorkbook(f.file().toFile())) {
                    List<Sheet> inFile = book.getSheets().toList();
                    assertThat(inFile).hasSize(f.facts().sheets());
                    for (Sheet sheet : inFile) {
                        List<Row> rows = sheet.read();
                        assertThat(rows.get(0).getCellAsString(0)).contains("ID");
                        assertThat(rows.size() - 1).isLessThanOrEqualTo(LIMIT);
                        for (Row row : rows.subList(1, rows.size())) {
                            assertThat(row.getCellAsNumber(0).orElseThrow().longValue()).isEqualTo(++ids);
                        }
                    }
                }
                sheets += f.facts().sheets();
            }
        }
        assertThat(plan.getSheets()).isEqualTo(format.equals("XLSX") && per == RowScope.SHEET ? sheets : 0);
    }

    @Test
    void xlsxContinuationSheetsAreNamedInOrder() throws IOException {
        List<Finished> finished = run("XLSX", List.of(2L * LIMIT + 1));
        assertThat(finished).hasSize(1);
        try (ReadableWorkbook book = new ReadableWorkbook(finished.get(0).file().toFile())) {
            assertThat(book.getSheets().map(Sheet::getName).toList()).containsExactly("Sheet0", "Sheet0 (2)", "Sheet0 (3)");
        }
    }

    @Test
    void fileNamesFollowPartsAndSheets() {
        assertThat(run("CSV", List.of(3L)).get(0).fileName()).isEqualTo("T_C1.csv");
        assertThat(run("XLSX", List.of(3L)).get(0).fileName()).isEqualTo("T_C1.xlsx");
        assertThat(run("CSV", List.of(LIMIT + 1L)).stream().map(Finished::fileName))
                .containsExactly("T_C1_part1.csv", "T_C1_part2.csv");
        assertThat(run("CSV", List.of(1L, 1L)).stream().map(Finished::fileName))
                .containsExactly("T_C1_s0_part1.csv", "T_C1_s1_part2.csv");
        assertThat(run("XLSX", List.of(3L * LIMIT + 7)).stream().map(Finished::contentType).distinct())
                .containsExactly(new XlsxWriter().contentType());
    }

    @Test
    void aFinishedPartIsHandedOverBeforeTheNextRowIsWritten() {
        List<Finished> finished = new ArrayList<>();
        PartingWriter parting = new PartingWriter(new CsvWriter(), OPTIONS, new RowLimit(2, RowScope.FILE), MAX_SHEETS,
                FileNames.of("r", Map.of(), false), dir, finished::add);
        parting.beginSheet(new ReportWriter.Sheet("s", "S", COLUMNS));
        for (int i = 0; i < 4; i++) {
            parting.row(new Object[] {(long) i});
        }
        assertThat(finished).hasSize(1);
        assertThat(finished.get(0).file()).exists();
        parting.row(new Object[] {9L});
        assertThat(finished).hasSize(2);
        parting.endSheet();
        assertThat(parting.close()).isEqualTo(3);
        assertThat(finished).hasSize(3);
    }

    @Test
    void theNotesAreOnEveryPart() throws IOException {
        List<Finished> finished = new ArrayList<>();
        PartingWriter parting = new PartingWriter(new PdfWriter(), OPTIONS, new RowLimit(2, RowScope.FILE), MAX_SHEETS,
                FileNames.of("r", Map.of(), false), dir, finished::add);
        parting.beginSheet(new ReportWriter.Sheet("s", "S", COLUMNS, List.of("Campaign: C1")));
        for (long i = 0; i < 3; i++) {
            parting.row(new Object[] {i});
        }
        parting.endSheet();
        parting.close();
        assertThat(finished).hasSize(2);
        for (Finished f : finished) {
            try (PdfReader pdf = new PdfReader(f.file().toString())) {
                assertThat(new PdfTextExtractor(pdf).getTextFromPage(1)).contains("Campaign: C1");
            }
        }
    }

    @Test
    void misuseIsRejected() {
        PartingWriter parting = new PartingWriter(new CsvWriter(), OPTIONS, new RowLimit(2, RowScope.FILE), MAX_SHEETS,
                FileNames.of("r", Map.of(), false), dir, f -> { });
        assertThatThrownBy(() -> parting.row(new Object[] {1L})).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(parting::close).isInstanceOf(IllegalStateException.class);
        parting.beginSheet(new ReportWriter.Sheet("s", "S", COLUMNS));
        assertThatThrownBy(() -> parting.beginSheet(new ReportWriter.Sheet("t", "T", COLUMNS))).isInstanceOf(IllegalStateException.class);
        parting.abort();
    }

    private static final class StubWriter implements ReportWriter {

        final List<StubPart> parts = new ArrayList<>();
        boolean endSheetThrows;
        long maxRows = Long.MAX_VALUE;

        @Override
        public String format() {
            return "STUB";
        }

        @Override
        public String contentType() {
            return "x/stub";
        }

        @Override
        public String extension() {
            return "stub";
        }

        @Override
        public long maxRowsPerSheet() {
            return maxRows;
        }

        @Override
        public Part open(Path file, Options options) {
            StubPart part = new StubPart(endSheetThrows);
            parts.add(part);
            return part;
        }
    }

    private static final class StubPart implements ReportWriter.Part {

        final boolean endSheetThrows;
        int closes;
        int rows;

        StubPart(boolean endSheetThrows) {
            this.endSheetThrows = endSheetThrows;
        }

        @Override
        public void beginSheet(ReportWriter.Sheet sheet) {
        }

        @Override
        public void row(Object[] values) {
            rows++;
        }

        @Override
        public void endSheet() {
            if (endSheetThrows) {
                throw new IllegalStateException("boom");
            }
        }

        @Override
        public void close() {
            closes++;
        }

        @Override
        public ReportWriter.Facts facts() {
            return new ReportWriter.Facts(rows, 1, 0);
        }
    }

    private PartingWriter stubbed(StubWriter writer, long rows, List<Finished> out, java.util.function.Consumer<Finished> callback) {
        return new PartingWriter(writer, OPTIONS, new RowLimit((int) rows, RowScope.FILE), MAX_SHEETS, FileNames.of("r", Map.of(), false), dir,
                callback != null ? callback : out::add);
    }

    @Test
    void aFailingEndSheetStillClosesThePart() {
        StubWriter writer = new StubWriter();
        writer.endSheetThrows = true;
        PartingWriter parting = stubbed(writer, 10, new ArrayList<>(), null);
        parting.beginSheet(new ReportWriter.Sheet("s", "S", COLUMNS));
        parting.row(new Object[] {1L});
        parting.endSheet();
        assertThatThrownBy(parting::close).isInstanceOf(IllegalStateException.class);
        assertThat(writer.parts.get(0).closes).isGreaterThanOrEqualTo(1);
        parting.abort();
    }

    @Test
    void abortClosesTheOpenPartAndHandsNothingOver() {
        StubWriter writer = new StubWriter();
        List<Finished> out = new ArrayList<>();
        PartingWriter parting = stubbed(writer, 10, out, null);
        parting.beginSheet(new ReportWriter.Sheet("s", "S", COLUMNS));
        parting.row(new Object[] {1L});
        parting.abort();
        assertThat(writer.parts.get(0).closes).isEqualTo(1);
        assertThat(out).isEmpty();
        parting.abort();
        assertThat(writer.parts.get(0).closes).isEqualTo(1);
    }

    @Test
    void aThrowingCallbackLeavesNoOpenHandle() {
        StubWriter writer = new StubWriter();
        PartingWriter parting = stubbed(writer, 1, null, f -> {
            throw new IllegalStateException("upload failed");
        });
        parting.beginSheet(new ReportWriter.Sheet("s", "S", COLUMNS));
        parting.row(new Object[] {1L});
        assertThatThrownBy(() -> parting.row(new Object[] {2L})).isInstanceOf(IllegalStateException.class);
        assertThat(writer.parts).hasSize(1);
        assertThat(writer.parts.get(0).closes).isEqualTo(1);
        parting.abort();
        assertThat(writer.parts.get(0).closes).isEqualTo(1);
    }

    @Test
    void theWriterCapsRowsPerSheetBelowTheConfiguredLimit() {
        StubWriter writer = new StubWriter();
        writer.maxRows = 3;
        List<Finished> out = new ArrayList<>();
        PartingWriter parting = stubbed(writer, 100, out, null);
        parting.beginSheet(new ReportWriter.Sheet("s", "S", COLUMNS));
        for (long i = 0; i < 7; i++) {
            parting.row(new Object[] {i});
        }
        parting.endSheet();
        assertThat(parting.close()).isEqualTo(3);
        assertThat(out).extracting(f -> f.facts().rows()).containsExactly(3L, 3L, 1L);
    }
}
