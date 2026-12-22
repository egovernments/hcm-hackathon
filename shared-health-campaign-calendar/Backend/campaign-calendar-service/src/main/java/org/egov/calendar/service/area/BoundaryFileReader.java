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
            List<List<String>> raw = lower.endsWith(".csv") ? readCsv(file) : readXlsx(file);
            return toTable(raw);
        } catch (IOException | javax.xml.stream.XMLStreamException e) {
            throw new CustomException(ErrorCodes.INVALID_AREA_FILE,
                    "The file could not be read as an HCM boundary export (.xlsx or .csv)");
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

    private static List<List<String>> readXlsx(Path file) throws IOException, javax.xml.stream.XMLStreamException {
        XMLInputFactory xml = XMLInputFactory.newFactory();
        xml.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        xml.setProperty("javax.xml.stream.isSupportingExternalEntities", false);
        try (ZipFile zip = new ZipFile(file.toFile())) {
            List<String> shared = new ArrayList<>();
            ZipEntry sst = zip.getEntry("xl/sharedStrings.xml");
            if (sst != null) {
                try (InputStream in = zip.getInputStream(sst)) {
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
            try (InputStream in = zip.getInputStream(sheet)) {
                XMLStreamReader x = xml.createXMLStreamReader(in);
                Map<Integer, String> row = null;
                String cellRef = null;
                String cellType = null;
                StringBuilder inline = null;
                while (x.hasNext()) {
                    int ev = x.next();
                    if (ev == XMLStreamConstants.START_ELEMENT) {
                        switch (x.getLocalName()) {
                            case "row" -> row = new HashMap<>();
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
                            for (int i = 0; i <= max; i++) {
                                cells.add(row.getOrDefault(i, ""));
                            }
                            rows.add(cells);
                            row = null;
                        }
                    }
                }
            }
            return rows;
        }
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

    private static List<List<String>> readCsv(Path file) throws IOException {
        List<List<String>> rows = new ArrayList<>();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(Files.newInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            boolean first = true;
            while ((line = r.readLine()) != null) {
                if (first && line.startsWith("\uFEFF")) {
                    line = line.substring(1);
                }
                first = false;
                rows.add(parseCsvLine(line));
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
