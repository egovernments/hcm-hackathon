package org.egov.calendar.service.area;

import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;

import javax.xml.stream.XMLInputFactory;
import javax.xml.stream.XMLStreamConstants;
import javax.xml.stream.XMLStreamReader;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Reads HCM's boundary export: one column per level (Country, Province, District, ...) followed by a code
 * column ("Service Boundary Code"); other columns (translations, latitude, longitude) are ignored.
 * Accepts the .xlsx HCM gives, or the same table saved as .csv. Reads row by row, so large files (80,000+
 * rows) do not need much memory.
 */
public final class BoundaryFileReader {

    private BoundaryFileReader() {
    }

    /** The file's level names and its rows. */
    public record Table(List<String> levelNames, List<Row> rows) {
    }

    /** One row: the names from the top level down (blank below the row's own level) and its code. */
    public record Row(List<String> names, String code) {
    }

    public static Table read(Path file, String fileName) {
        String lower = fileName == null ? "" : fileName.toLowerCase(Locale.ROOT);
        try {
            List<List<String>> raw = lower.endsWith(".csv") ? readCsv(file, Limits.NONE) : readXlsx(file, Limits.NONE);
            return toTable(raw);
        } catch (IOException | javax.xml.stream.XMLStreamException e) {
            throw new CustomException(ErrorCodes.INVALID_AREA_FILE,
                    "The file could not be read as an HCM boundary export (.xlsx or .csv)");
        }
    }

    /**
     * How much of a file is read. A small .xlsx can unpack to gigabytes, so a file anyone may upload needs a limit.
     *
     * @param keepRowNumbers put back the empty rows Excel leaves out, so row numbers match what the person sees
     */
    public record Limits(long maxUnpackedBytes, int maxRows, int maxColumns, boolean keepRowNumbers) {
        static final Limits NONE = new Limits(Long.MAX_VALUE, Integer.MAX_VALUE, Integer.MAX_VALUE, false);
    }

    /** The file holds more than the limits allow. */
    private static final class TooLargeException extends IOException {
        TooLargeException() {
            super("over the limit");
        }
    }

    /** The rows of a .csv, or of the first sheet of an .xlsx, as text. For files other than the boundary export. */
    public static List<List<String>> readRows(Path file, String fileName, Limits limits) {
        String lower = fileName == null ? "" : fileName.toLowerCase(Locale.ROOT);
        try {
            return lower.endsWith(".csv") ? readCsv(file, limits) : readXlsx(file, limits);
        } catch (TooLargeException e) {
            throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_FILE,
                    "The file has too much in it: at most " + limits.maxRows() + " rows");
        } catch (IOException | RuntimeException | javax.xml.stream.XMLStreamException e) {
            throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_FILE, "The file could not be read. Send a .csv or .xlsx file");
        }
    }

    private static Table toTable(List<List<String>> raw) {
        if (raw.isEmpty()) {
            throw new CustomException(ErrorCodes.INVALID_AREA_FILE, "The file is empty");
        }
        List<String> header = raw.get(0);
        int codeCol = -1;
        for (int i = 0; i < header.size(); i++) {
            if (header.get(i) != null && header.get(i).toLowerCase(Locale.ROOT).contains("code")) {
                codeCol = i;
                break;
            }
        }
        if (codeCol < 1) {
            throw new CustomException(ErrorCodes.INVALID_AREA_FILE,
                    "The first row must name the levels (Country, Province, District, ...) followed by a code column "
                            + "such as \"Service Boundary Code\"");
        }
        List<String> levels = new ArrayList<>();
        for (int i = 0; i < codeCol; i++) {
            levels.add(header.get(i) == null ? "" : header.get(i).trim());
        }
        List<Row> rows = new ArrayList<>();
        for (int r = 1; r < raw.size(); r++) {
            List<String> cells = raw.get(r);
            List<String> names = new ArrayList<>();
            for (int i = 0; i < codeCol; i++) {
                names.add(i < cells.size() && cells.get(i) != null ? cells.get(i).trim() : "");
            }
            String code = codeCol < cells.size() && cells.get(codeCol) != null ? cells.get(codeCol).trim() : "";
            if (names.stream().anyMatch(n -> !n.isEmpty())) {
                rows.add(new Row(names, code));
            }
        }
        return new Table(levels, rows);
    }

    private static List<List<String>> readXlsx(Path file, Limits limits) throws IOException, javax.xml.stream.XMLStreamException {
        XMLInputFactory xml = XMLInputFactory.newFactory();
        xml.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        xml.setProperty("javax.xml.stream.isSupportingExternalEntities", false);
        try (ZipFile zip = new ZipFile(file.toFile())) {
            List<String> shared = new ArrayList<>();
            ZipEntry sst = zip.getEntry("xl/sharedStrings.xml");
            if (sst != null) {
                try (InputStream in = limited(zip.getInputStream(sst), limits)) {
                    XMLStreamReader x = xml.createXMLStreamReader(in);
                    StringBuilder current = null;
                    while (x.hasNext()) {
                        int ev = x.next();
                        if (ev == XMLStreamConstants.START_ELEMENT && x.getLocalName().equals("si")) {
                            current = new StringBuilder();
                        } else if (ev == XMLStreamConstants.START_ELEMENT && x.getLocalName().equals("t") && current != null) {
                            current.append(x.getElementText());
                        } else if (ev == XMLStreamConstants.END_ELEMENT && x.getLocalName().equals("si")) {
                            shared.add(current == null ? "" : current.toString());
                            current = null;
                        }
                    }
                }
            }
            ZipEntry sheet = zip.getEntry("xl/worksheets/sheet1.xml");
            if (sheet == null) {
                throw new IOException("no first sheet");
            }
            List<List<String>> rows = new ArrayList<>();
            try (InputStream in = limited(zip.getInputStream(sheet), limits)) {
                XMLStreamReader x = xml.createXMLStreamReader(in);
                Map<Integer, String> row = null;
                String cellRef = null;
                String cellType = null;
                StringBuilder inline = null;
                while (x.hasNext()) {
                    int ev = x.next();
                    if (ev == XMLStreamConstants.START_ELEMENT) {
                        switch (x.getLocalName()) {
                            case "row" -> {
                                row = new HashMap<>();
                                if (limits.keepRowNumbers()) {
                                    padTo(rows, x.getAttributeValue(null, "r"), limits);
                                }
                            }
                            case "c" -> {
                                cellRef = x.getAttributeValue(null, "r");
                                cellType = x.getAttributeValue(null, "t");
                                inline = null;
                            }
                            case "v" -> {
                                String v = x.getElementText();
                                if (row != null && cellRef != null) {
                                    String value = "s".equals(cellType) ? shared.get(Integer.parseInt(v.trim())) : v;
                                    row.put(column(cellRef), value);
                                }
                            }
                            case "is" -> inline = new StringBuilder();
                            case "t" -> {
                                if (inline != null) {
                                    inline.append(x.getElementText());
                                }
                            }
                            default -> {
                            }
                        }
                    } else if (ev == XMLStreamConstants.END_ELEMENT) {
                        if (x.getLocalName().equals("is") && row != null && cellRef != null && inline != null) {
                            row.put(column(cellRef), inline.toString());
                            inline = null;
                        } else if (x.getLocalName().equals("row") && row != null) {
                            int max = row.keySet().stream().mapToInt(Integer::intValue).max().orElse(-1);
                            List<String> cells = new ArrayList<>();
                            for (int i = 0; i <= max && i < limits.maxColumns(); i++) {
                                cells.add(row.getOrDefault(i, ""));
                            }
                            add(rows, cells, limits);
                            row = null;
                        }
                    }
                }
            }
            return rows;
        }
    }

    private static void add(List<List<String>> rows, List<String> cells, Limits limits) throws TooLargeException {
        if (rows.size() >= limits.maxRows()) {
            throw new TooLargeException();
        }
        rows.add(cells);
    }

    private static void padTo(List<List<String>> rows, String rowNumber, Limits limits) throws TooLargeException {
        int before = rowNumber == null || !rowNumber.matches("\\d{1,7}") ? 0 : Integer.parseInt(rowNumber) - 1;
        while (rows.size() < before) {
            add(rows, List.of(), limits);
        }
    }

    /** Stops reading once more than the limit has been unpacked. */
    private static InputStream limited(InputStream in, Limits limits) {
        return new java.io.FilterInputStream(in) {
            private long left = limits.maxUnpackedBytes();

            @Override
            public int read() throws IOException {
                int b = super.read();
                count(b < 0 ? 0 : 1);
                return b;
            }

            @Override
            public int read(byte[] b, int off, int len) throws IOException {
                int n = super.read(b, off, len);
                count(Math.max(n, 0));
                return n;
            }

            private void count(int n) throws IOException {
                left -= n;
                if (left < 0) {
                    throw new TooLargeException();
                }
            }
        };
    }

    /** Column index (0-based) from a cell reference such as "AB12". */
    static int column(String ref) {
        int n = 0;
        for (char ch : ref.toCharArray()) {
            if (ch < 'A' || ch > 'Z') {
                break;
            }
            n = n * 26 + (ch - 'A' + 1);
        }
        return n - 1;
    }

    private static List<List<String>> readCsv(Path file, Limits limits) throws IOException {
        List<List<String>> rows = new ArrayList<>();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(Files.newInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            boolean first = true;
            while ((line = r.readLine()) != null) {
                if (first && line.startsWith("\uFEFF")) {
                    line = line.substring(1);
                }
                first = false;
                add(rows, parseCsvLine(line), limits);
            }
        }
        return rows;
    }

    static List<String> parseCsvLine(String line) {
        List<String> out = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        boolean quoted = false;
        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            if (quoted) {
                if (c == '"' && i + 1 < line.length() && line.charAt(i + 1) == '"') {
                    cur.append('"');
                    i++;
                } else if (c == '"') {
                    quoted = false;
                } else {
                    cur.append(c);
                }
            } else if (c == '"') {
                quoted = true;
            } else if (c == ',') {
                out.add(cur.toString());
                cur.setLength(0);
            } else {
                cur.append(c);
            }
        }
        out.add(cur.toString());
        return out;
    }
}
