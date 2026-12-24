package org.egov.hcm.report.core.export;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.function.UnaryOperator;
import org.egov.hcm.report.core.export.CsvWriter.Cell;
import org.egov.hcm.report.model.ColumnType;
import org.openpdf.text.Document;
import org.openpdf.text.DocumentException;
import org.openpdf.text.Element;
import org.openpdf.text.ExceptionConverter;
import org.openpdf.text.Font;
import org.openpdf.text.PageSize;
import org.openpdf.text.Paragraph;
import org.openpdf.text.Phrase;
import org.openpdf.text.Rectangle;
import org.openpdf.text.pdf.BaseFont;
import org.openpdf.text.pdf.ColumnText;
import org.openpdf.text.pdf.PdfPCell;
import org.openpdf.text.pdf.PdfPTable;
import org.openpdf.text.pdf.PdfPageEventHelper;
import org.springframework.stereotype.Component;

@Component
public class PdfWriter implements ReportWriter {

    static final int FLUSH_EVERY = 100;
    static final char NOT_PRINTABLE = '\u25A1';

    private static final String FONT = "font-fallback/LiberationSans-Regular.ttf";
    private static final float MARGIN = 28;
    private static final float PADDING = 2;
    private static final float TITLE_SIZE = 13;
    private static final float TEXT_SIZE = 9;
    private static final float WIDE_TEXT_SIZE = 7;
    private static final float MIN_COLUMN_EMS = 5;
    private static final float MAX_COLUMN_EMS = 16;
    private static final float MAX_PAGE_SIDE = 14_400;

    @Override
    public String format() {
        return "PDF";
    }

    @Override
    public String contentType() {
        return "application/pdf";
    }

    @Override
    public String extension() {
        return "pdf";
    }

    @Override
    public int maxSheets() {
        return 1;
    }

    @Override
    public boolean compressible() {
        return false;
    }

    @Override
    public Part open(Path file, Options options) {
        try {
            BaseFont font = font();
            return new PdfPart(file, Files.newOutputStream(file), font, options);
        } catch (IOException | DocumentException e) {
            throw ReportWriter.failure();
        }
    }

    // One font object per part: OpenPDF re-reads it while closing a document, so sharing it is not thread safe.
    private static BaseFont font() throws IOException {
        try (InputStream in = BaseFont.class.getClassLoader().getResourceAsStream(FONT)) {
            if (in == null) {
                throw new IOException("font not found");
            }
            return BaseFont.createFont(FONT, BaseFont.IDENTITY_H, BaseFont.EMBEDDED, false, in.readAllBytes(), null);
        }
    }

    private static final class PdfPart implements Part {

        private final Path file;
        private final OutputStream out;
        private final BaseFont font;
        private final Options options;
        private final List<String[]> pending = new ArrayList<>();
        private Sheet sheet;
        private Cell[] cells;
        private Document document;
        private org.openpdf.text.pdf.PdfWriter pdf;
        private PdfPTable table;
        private Font textFont;
        private boolean ended;
        private long rows;
        private boolean closed;
        private Facts facts;

        PdfPart(Path file, OutputStream out, BaseFont font, Options options) {
            this.file = file;
            this.out = out;
            this.font = font;
            this.options = options;
        }

        @Override
        public void beginSheet(Sheet next) {
            if (sheet != null) {
                throw new IllegalStateException("a PDF file holds one sheet");
            }
            sheet = next;
            cells = next.columns().stream().map(c -> new Cell(c, options, UnaryOperator.identity())).toArray(Cell[]::new);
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
                text[i] = printable(cells[i].text(values[i]));
            }
            pending.add(text);
            rows++;
            if (pending.size() == FLUSH_EVERY) {
                flush();
            }
        }

        @Override
        public void endSheet() {
            if (cells == null) {
                return;
            }
            cells = null;
            if (table == null || !pending.isEmpty()) {
                flush();
            }
            try {
                document.close();
            } catch (DocumentException | ExceptionConverter e) {
                throw ReportWriter.failure();
            }
            ended = true;
        }

        @Override
        public void close() {
            if (closed) {
                return;
            }
            closed = true;
            try {
                out.close();
                if (ended) {
                    facts = new Facts(rows, 1, Files.size(file));
                }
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

        private void flush() {
            try {
                if (table == null) {
                    start();
                }
                for (String[] row : pending) {
                    for (int i = 0; i < row.length; i++) {
                        table.addCell(cell(i, row[i], textFont));
                    }
                }
                table.setHeaderRows(rows == 0 ? 0 : 1);
                // OpenPDF may already be on a new page after a batch and would then leave the header out.
                if (pdf.getVerticalPosition(true) >= document.top()) {
                    table.setSkipFirstHeader(false);
                }
                pending.clear();
                document.add(table);
            } catch (DocumentException | ExceptionConverter e) {
                throw ReportWriter.failure();
            }
        }

        private void start() {
            String title = printable(sheet.name() == null ? "" : sheet.name());
            String[] labels = sheet.columns().stream().map(c -> printable(c.label())).toArray(String[]::new);
            float a4 = PageSize.A4.getHeight() - 2 * MARGIN;
            float size = TEXT_SIZE;
            float[] widths = widths(labels, size);
            if (sum(widths) > a4) {
                size = WIDE_TEXT_SIZE;
                widths = widths(labels, size);
            }
            float width = Math.min(Math.max(sum(widths), a4) + 2 * MARGIN, MAX_PAGE_SIDE);
            float height = width * PageSize.A4.getWidth() / PageSize.A4.getHeight();
            textFont = new Font(font, size);
            document = new Document(new Rectangle(width, height), MARGIN, MARGIN, MARGIN, MARGIN);
            pdf = org.openpdf.text.pdf.PdfWriter.getInstance(document, out);
            pdf.setPageEvent(new PageNumbers(textFont));
            document.addTitle(title);
            document.open();
            Paragraph heading = new Paragraph(title, new Font(font, TITLE_SIZE, Font.BOLD));
            heading.setSpacingAfter(6);
            document.add(heading);
            for (String note : sheet.notes()) {
                Paragraph line = new Paragraph(printable(note), new Font(font, TEXT_SIZE));
                line.setSpacingAfter(2);
                document.add(line);
            }
            table = new PdfPTable(widths);
            table.setWidthPercentage(100);
            table.setComplete(false);
            Font headerFont = new Font(font, size, Font.BOLD);
            for (int i = 0; i < labels.length; i++) {
                PdfPCell cell = cell(i, labels[i], headerFont);
                cell.setGrayFill(0.9f);
                table.addCell(cell);
            }
        }

        private PdfPCell cell(int column, String text, Font face) {
            PdfPCell cell = new PdfPCell(new Phrase(text, face));
            cell.setPadding(PADDING);
            cell.setUseAscender(true);
            cell.setUseDescender(true);
            cell.setBorderWidth(0.3f);
            ColumnType type = sheet.columns().get(column).type();
            if (type == ColumnType.INTEGER || type == ColumnType.DECIMAL || type == ColumnType.PERCENT) {
                cell.setHorizontalAlignment(Element.ALIGN_RIGHT);
            }
            return cell;
        }

        private float[] widths(String[] labels, float size) {
            float[] widths = new float[labels.length];
            for (int i = 0; i < widths.length; i++) {
                float widest = font.getWidthPoint(labels[i], size) * 1.1f;
                for (String[] row : pending) {
                    widest = Math.max(widest, font.getWidthPoint(row[i], size));
                }
                widths[i] = Math.clamp(widest + 2 * PADDING + 1, MIN_COLUMN_EMS * size, MAX_COLUMN_EMS * size);
            }
            return widths;
        }

        private static float sum(float[] values) {
            float sum = 0;
            for (float value : values) {
                sum += value;
            }
            return sum;
        }

        private String printable(String text) {
            StringBuilder out = new StringBuilder(text.length());
            Normalizer.normalize(text, Normalizer.Form.NFC).replaceAll("\\r\\n?", "\n").codePoints().forEach(c -> {
                if (c == '\n') {
                    out.append('\n');
                } else if (c == '\t' || Character.isSpaceChar(c)) {
                    out.append(' ');
                } else if (Character.getType(c) == Character.FORMAT) {
                    return;
                } else if (Character.isISOControl(c) || rightToLeft(c) || !font.charExists(c)) {
                    out.append(NOT_PRINTABLE);
                } else {
                    out.appendCodePoint(c);
                }
            });
            return out.toString();
        }

        private static boolean rightToLeft(int c) {
            byte direction = Character.getDirectionality(c);
            return direction == Character.DIRECTIONALITY_RIGHT_TO_LEFT || direction == Character.DIRECTIONALITY_RIGHT_TO_LEFT_ARABIC;
        }
    }

    private static final class PageNumbers extends PdfPageEventHelper {

        private final Font font;

        PageNumbers(Font font) {
            this.font = font;
        }

        @Override
        public void onEndPage(org.openpdf.text.pdf.PdfWriter writer, Document document) {
            ColumnText.showTextAligned(writer.getDirectContent(), Element.ALIGN_RIGHT,
                    new Phrase(String.valueOf(writer.getPageNumber()), font), document.right(), document.bottom() - 14, 0);
        }
    }
}
