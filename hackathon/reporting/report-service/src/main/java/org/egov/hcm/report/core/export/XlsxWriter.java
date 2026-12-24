package org.egov.hcm.report.core.export;

import java.io.IOException;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZonedDateTime;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.dhatim.fastexcel.Workbook;
import org.dhatim.fastexcel.Worksheet;
import org.egov.hcm.report.model.ColumnType;
import org.springframework.stereotype.Component;

@Component
public class XlsxWriter implements ReportWriter {

    private static final String DATE_FORMAT = "yyyy-mm-dd";
    private static final String DATETIME_FORMAT = "yyyy-mm-dd hh:mm:ss";
    private static final Pattern EDGE = Pattern.compile("^['\\s]+|['\\s]+$");
    private static final int FLUSH_EVERY = 1000;
    private static final int MAX_TEXT = 32767;
    private static final int MIN_WIDTH = 12;
    private static final int DATETIME_WIDTH = 20;
    private static final int MAX_WIDTH = 50;
    private static final String FORBIDDEN_IN_NAME = "[]:*?/\\";

    @Override
    public String format() {
        return "XLSX";
    }

    @Override
    public String contentType() {
        return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    }

    @Override
    public String extension() {
        return "xlsx";
    }

    @Override
    public long maxRowsPerSheet() {
        return 1_048_575;
    }

    @Override
    public boolean compressible() {
        return false;
    }

    @Override
    public Part open(Path file, Options options) {
        try {
            OutputStream out = Files.newOutputStream(file);
            return new XlsxPart(file, out, new Workbook(out, "report-service", "1.0"), options);
        } catch (IOException e) {
            throw ReportWriter.failure();
        }
    }

    static String sheetName(String requested, int maxLength, Set<String> taken) {
        StringBuilder clean = new StringBuilder();
        String source = requested == null ? "" : requested;
        for (int i = 0; i < source.length(); i++) {
            char c = source.charAt(i);
            clean.append(c < 0x20 || FORBIDDEN_IN_NAME.indexOf(c) >= 0 ? '_' : c);
        }
        String base = clean.toString();
        String name = fit(base, maxLength);
        for (int n = 2; taken.contains(name.toLowerCase(Locale.ROOT)); n++) {
            String suffix = " (" + n + ")";
            name = fit(base, Math.max(1, maxLength - suffix.length())) + suffix;
        }
        taken.add(name.toLowerCase(Locale.ROOT));
        return name;
    }

    private static String fit(String text, int max) {
        String cut = text.strip();
        cut = cut.length() <= Math.max(1, max) ? cut : cut.substring(0, Math.max(1, max));
        if (!cut.isEmpty() && Character.isHighSurrogate(cut.charAt(cut.length() - 1))) {
            cut = cut.substring(0, cut.length() - 1);
        }
        cut = EDGE.matcher(cut).replaceAll("");
        return cut.isEmpty() ? "Sheet" : cut;
    }

    static String xmlSafe(String text) {
        int length = text.length();
        boolean clean = length <= MAX_TEXT;
        for (int i = 0; i < length && clean; i++) {
            clean = legal(text.charAt(i));
        }
        if (clean) {
            return text;
        }
        StringBuilder out = new StringBuilder(Math.min(length, MAX_TEXT));
        for (int i = 0; i < length && out.length() < MAX_TEXT; i++) {
            char c = text.charAt(i);
            if (Character.isHighSurrogate(c) && i + 1 < length && Character.isLowSurrogate(text.charAt(i + 1))) {
                if (out.length() + 2 <= MAX_TEXT) {
                    out.append(c).append(text.charAt(++i));
                }
            } else if (legal(c)) {
                out.append(c);
            }
        }
        return out.toString();
    }

    private static boolean legal(char c) {
        return c == '\t' || c == '\n' || c == '\r' || (c >= 0x20 && c <= 0xD7FF) || (c >= 0xE000 && c <= 0xFFFD);
    }

    private static final class XlsxPart implements Part {

        private final Path file;
        private final OutputStream out;
        private final Workbook workbook;
        private final Options options;
        private final Set<String> names = new HashSet<>();
        private Worksheet sheet;
        private List<Column> columns;
        private String[] formats;
        private int[] widths;
        private int nextRow;
        private int sheets;
        private long rows;
        private boolean closed;
        private Facts facts;

        XlsxPart(Path file, OutputStream out, Workbook workbook, Options options) {
            this.file = file;
            this.out = out;
            this.workbook = workbook;
            this.options = options;
        }

        @Override
        public void beginSheet(Sheet spec) {
            if (sheet != null) {
                throw new IllegalStateException("a sheet is open");
            }
            sheet = workbook.newWorksheet(sheetName(spec.name(), options.maxSheetNameLength(), names));
            sheets++;
            columns = spec.columns();
            formats = new String[columns.size()];
            widths = new int[columns.size()];
            for (int i = 0; i < formats.length; i++) {
                Column column = columns.get(i);
                formats[i] = column.format() != null ? column.format() : defaultFormat(column.type());
                widen(i, Math.max(column.label().length() + 2, column.type() == ColumnType.DATETIME ? DATETIME_WIDTH : MIN_WIDTH));
            }
            if (options.freezeHeader()) {
                sheet.freezePane(0, 1);
            }
            for (int i = 0; i < formats.length; i++) {
                sheet.inlineString(0, i, xmlSafe(columns.get(i).label()));
                sheet.style(0, i).bold().set();
            }
            nextRow = 1;
        }

        @Override
        public void row(Object[] values) {
            if (sheet == null) {
                throw new IllegalStateException("no open sheet");
            }
            if (values.length != formats.length) {
                throw new IllegalArgumentException("row has " + values.length + " values for " + formats.length + " columns");
            }
            int r = nextRow;
            for (int c = 0; c < values.length; c++) {
                cell(r, c, values[c], columns.get(c).type());
                // Widths are written with the first flush, so later rows cannot change them.
                if (r < FLUSH_EVERY && values[c] instanceof String s) {
                    widen(c, s.length() + 2);
                }
            }
            nextRow++;
            rows++;
            if (nextRow % FLUSH_EVERY == 0) {
                flush();
            }
        }

        private void widen(int c, int width) {
            if (width > widths[c]) {
                widths[c] = Math.min(width, MAX_WIDTH);
                sheet.width(c, widths[c]);
            }
        }

        private void cell(int r, int c, Object value, ColumnType type) {
            switch (value) {
                case null -> { }
                case String s -> sheet.inlineString(r, c, xmlSafe(s));
                case Boolean b -> sheet.value(r, c, b);
                case Double d -> number(r, c, Double.isFinite(d) ? d : null);
                case Float f -> number(r, c, Float.isFinite(f) ? new BigDecimal(f.toString()) : null);
                case BigDecimal d -> number(r, c, d);
                case Long l -> number(r, c, l);
                case Integer i -> number(r, c, i);
                case Number n -> number(r, c, n.doubleValue());
                case LocalDate d -> date(r, c, d);
                case LocalDateTime t -> time(r, c, t, type);
                case Instant i -> time(r, c, i.atZone(options.zone()).toLocalDateTime(), type);
                case OffsetDateTime t -> time(r, c, t.atZoneSameInstant(options.zone()).toLocalDateTime(), type);
                case ZonedDateTime t -> time(r, c, t.withZoneSameInstant(options.zone()).toLocalDateTime(), type);
                default -> sheet.inlineString(r, c, xmlSafe(value.toString()));
            }
        }

        private void number(int r, int c, Number n) {
            if (n == null) {
                return;
            }
            sheet.value(r, c, n);
            if (formats[c] != null) {
                sheet.style(r, c).format(formats[c]).set();
            }
        }

        private void date(int r, int c, LocalDate date) {
            sheet.value(r, c, date);
            sheet.style(r, c).format(columns.get(c).format() != null ? columns.get(c).format() : DATE_FORMAT).set();
        }

        private void time(int r, int c, LocalDateTime time, ColumnType type) {
            if (type == ColumnType.DATE) {
                date(r, c, time.toLocalDate());
                return;
            }
            sheet.value(r, c, time);
            sheet.style(r, c).format(columns.get(c).format() != null ? columns.get(c).format() : DATETIME_FORMAT).set();
        }

        private static String defaultFormat(ColumnType type) {
            return switch (type) {
                case DECIMAL -> "0.00####";
                case PERCENT -> "0.00\"%\"";
                default -> null;
            };
        }

        private void flush() {
            try {
                sheet.flush();
            } catch (IOException e) {
                throw ReportWriter.failure();
            }
        }

        @Override
        public void endSheet() {
            if (sheet == null) {
                throw new IllegalStateException("no open sheet");
            }
            if (options.autoFilter()) {
                sheet.setAutoFilter(0, 0, Math.max(nextRow - 1, 0), columns.size() - 1);
            }
            try {
                sheet.finish();
            } catch (IOException e) {
                throw ReportWriter.failure();
            }
            sheet = null;
        }

        @Override
        public void close() {
            if (closed) {
                return;
            }
            closed = true;
            try (out) {
                if (sheet != null) {
                    endSheet();
                }
                if (sheets == 0) {
                    throw new IllegalStateException("a workbook needs a sheet");
                }
                workbook.finish();
            } catch (IOException e) {
                throw ReportWriter.failure();
            }
            try {
                facts = new Facts(rows, sheets, Files.size(file));
            } catch (IOException e) {
                throw ReportWriter.failure();
            }
        }

        @Override
        public Facts facts() {
            if (facts == null) {
                throw new IllegalStateException("part not closed");
            }
            return facts;
        }
    }
}
