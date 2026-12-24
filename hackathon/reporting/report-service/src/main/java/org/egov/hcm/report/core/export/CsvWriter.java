package org.egov.hcm.report.core.export;

import java.io.BufferedWriter;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.function.UnaryOperator;
import org.egov.hcm.report.model.ColumnType;
import org.springframework.stereotype.Component;

@Component
public class CsvWriter implements ReportWriter {

    @Override
    public String format() {
        return "CSV";
    }

    @Override
    public String contentType() {
        return "text/csv; charset=utf-8";
    }

    @Override
    public String extension() {
        return "csv";
    }

    @Override
    public int maxSheets() {
        return 1;
    }

    @Override
    public Part open(Path file, Options options) {
        try {
            BufferedWriter out = new BufferedWriter(new OutputStreamWriter(Files.newOutputStream(file), StandardCharsets.UTF_8), 1 << 16);
            try {
                out.write('\uFEFF');
            } catch (IOException | RuntimeException e) {
                out.close();
                throw e;
            }
            return new CsvPart(file, out, options);
        } catch (IOException e) {
            throw ReportWriter.failure();
        }
    }

    static String guarded(String text) {
        return startsFormula(text) ? "'" + text : text;
    }

    static boolean startsFormula(String text) {
        if (text.isEmpty()) {
            return false;
        }
        return switch (text.charAt(0)) {
            case '=', '+', '-', '@', '\t', '\r' -> true;
            default -> false;
        };
    }

    private static final class CsvPart implements Part {

        private final Path file;
        private final BufferedWriter out;
        private final Options options;
        private List<Column> columns;
        private Cell[] cells;
        private int sheets;
        private long rows;
        private boolean closed;
        private Facts facts;

        CsvPart(Path file, BufferedWriter out, Options options) {
            this.file = file;
            this.out = out;
            this.options = options;
        }

        @Override
        public void beginSheet(Sheet sheet) {
            if (sheets > 0) {
                throw new IllegalStateException("a CSV file holds one sheet");
            }
            sheets = 1;
            columns = sheet.columns();
            cells = new Cell[columns.size()];
            String[] header = new String[columns.size()];
            for (int i = 0; i < cells.length; i++) {
                cells[i] = new Cell(columns.get(i), options, CsvWriter::guarded);
                header[i] = guarded(columns.get(i).label());
            }
            try {
                line(header);
            } catch (IOException e) {
                throw ReportWriter.failure();
            }
        }

        @Override
        public void row(Object[] values) {
            if (cells == null) {
                throw new IllegalStateException("no open sheet");
            }
            if (values.length != cells.length) {
                throw new IllegalArgumentException("row has " + values.length + " values for " + cells.length + " columns");
            }
            String[] text = new String[values.length];
            for (int i = 0; i < text.length; i++) {
                text[i] = cells[i].text(values[i]);
            }
            try {
                line(text);
            } catch (IOException e) {
                throw ReportWriter.failure();
            }
            rows++;
        }

        @Override
        public void endSheet() {
            cells = null;
        }

        @Override
        public void close() {
            if (closed) {
                return;
            }
            closed = true;
            try {
                out.close();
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

        private void line(String[] values) throws IOException {
            for (int i = 0; i < values.length; i++) {
                if (i > 0) {
                    out.write(',');
                }
                quote(values[i]);
            }
            out.write("\r\n");
        }

        private void quote(String text) throws IOException {
            boolean plain = true;
            for (int i = 0; i < text.length() && plain; i++) {
                char c = text.charAt(i);
                plain = c != ',' && c != '"' && c != '\r' && c != '\n';
            }
            if (plain) {
                out.write(text);
                return;
            }
            out.write('"');
            for (int i = 0; i < text.length(); i++) {
                char c = text.charAt(i);
                if (c == '"') {
                    out.write('"');
                }
                out.write(c);
            }
            out.write('"');
        }
    }

    static final class Cell {

        private final Column column;
        private final Options options;
        private final UnaryOperator<String> guard;
        private final DateTimeFormatter dateFormat;
        private final DecimalFormat numberFormat;

        Cell(Column column, Options options, UnaryOperator<String> guard) {
            this.column = column;
            this.options = options;
            this.guard = guard;
            String pattern = column.format() == null && column.type() == ColumnType.PERCENT ? "0.00" : column.format();
            boolean temporal = column.type() == ColumnType.DATE || column.type() == ColumnType.DATETIME;
            boolean numeric = column.type() == ColumnType.INTEGER || column.type() == ColumnType.DECIMAL || column.type() == ColumnType.PERCENT;
            this.dateFormat = pattern != null && temporal ? DateTimeFormatter.ofPattern(pattern, Locale.ROOT) : null;
            this.numberFormat = pattern != null && numeric
                    ? new DecimalFormat(pattern, DecimalFormatSymbols.getInstance(Locale.ROOT)) : null;
            if (numberFormat != null) {
                numberFormat.setRoundingMode(RoundingMode.HALF_UP);
            }
        }

        String text(Object value) {
            return switch (value) {
                case null -> "";
                case String s -> guard.apply(s);
                case Boolean b -> b.toString();
                case BigDecimal d -> numberFormat != null ? numberFormat.format(d) : d.toPlainString();
                case Double d -> finite(d) ? number(BigDecimal.valueOf(d)) : "";
                case Float f -> finite(f) ? number(new BigDecimal(f.toString())) : "";
                case Number n -> numberFormat != null ? numberFormat.format(n) : n.toString();
                case LocalDate d -> date(d);
                case LocalDateTime t -> temporal(t.atZone(options.zone()));
                case Instant i -> temporal(i.atZone(options.zone()));
                case OffsetDateTime t -> temporal(t.atZoneSameInstant(options.zone()));
                case ZonedDateTime t -> temporal(t.withZoneSameInstant(options.zone()));
                default -> {
                    yield guard.apply(value.toString());
                }
            };
        }

        private static boolean finite(double d) {
            return !Double.isNaN(d) && !Double.isInfinite(d);
        }

        private String number(BigDecimal d) {
            return numberFormat != null ? numberFormat.format(d) : d.toPlainString();
        }

        private String date(LocalDate d) {
            return dateFormat != null ? dateFormat.format(d) : DateTimeFormatter.ISO_LOCAL_DATE.format(d);
        }

        private String temporal(ZonedDateTime t) {
            if (dateFormat != null) {
                return dateFormat.format(t);
            }
            return column.type() == ColumnType.DATE ? DateTimeFormatter.ISO_LOCAL_DATE.format(t)
                    : DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(t);
        }
    }
}
