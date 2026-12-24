package org.egov.hcm.report.core.export;

import java.nio.file.Path;
import java.util.function.Consumer;
import org.egov.hcm.report.core.config.TemplateCatalog.RowLimit;
import org.egov.hcm.report.core.config.TemplateCatalog.RowScope;
import org.egov.hcm.report.core.export.ReportWriter.Facts;
import org.egov.hcm.report.core.export.ReportWriter.Options;
import org.egov.hcm.report.core.export.ReportWriter.Part;
import org.egov.hcm.report.core.export.ReportWriter.Sheet;

public class PartingWriter {

    public record Finished(int part, Path file, String fileName, String contentType, Facts facts) {
    }

    private final ReportWriter writer;
    private final Options options;
    private final long limit;
    private final boolean sheetsShareFile;
    private final int maxSheetsPerPart;
    private final FileNames names;
    private final Path dir;
    private final Consumer<Finished> onPart;

    private Part part;
    private Path partFile;
    private String partSheetKey;
    private int partNo;
    private int sheetsInPart;
    private Sheet sheet;
    private int segment;
    private long rowsInSegment;
    private boolean closed;

    public PartingWriter(ReportWriter writer, Options options, RowLimit limit, int maxSheetsPerPart, FileNames names,
            Path dir, Consumer<Finished> onPart) {
        if (limit.rows() < 1 || maxSheetsPerPart < 1) {
            throw new IllegalArgumentException("limits must be positive");
        }
        this.writer = writer;
        this.options = options;
        this.limit = Math.min(limit.rows(), writer.maxRowsPerSheet());
        this.sheetsShareFile = limit.per() == RowScope.SHEET && writer.maxSheets() > 1;
        this.maxSheetsPerPart = Math.min(maxSheetsPerPart, writer.maxSheets());
        this.names = names;
        this.dir = dir;
        this.onPart = onPart;
    }

    public void beginSheet(Sheet next) {
        if (sheet != null || closed) {
            throw new IllegalStateException("a sheet is open or the writer is closed");
        }
        sheet = next;
        segment = 0;
        startSegment();
    }

    public void row(Object[] values) {
        if (sheet == null) {
            throw new IllegalStateException("no open sheet");
        }
        if (rowsInSegment == limit) {
            startSegment();
        }
        part.row(values);
        rowsInSegment++;
    }

    public void endSheet() {
        if (sheet == null) {
            throw new IllegalStateException("no open sheet");
        }
        sheet = null;
    }

    public int close() {
        if (sheet != null) {
            throw new IllegalStateException("a sheet is open");
        }
        if (closed) {
            return partNo;
        }
        if (part == null) {
            throw new IllegalStateException("no sheet was written");
        }
        closed = true;
        finishPart(true);
        return partNo;
    }

    public void abort() {
        closed = true;
        Part open = part;
        part = null;
        if (open != null) {
            try {
                open.close();
            } catch (RuntimeException e) {
                return;
            }
        }
    }

    private void startSegment() {
        segment++;
        rowsInSegment = 0;
        if (sheetsShareFile) {
            if (part != null && sheetsInPart >= maxSheetsPerPart) {
                finishPart(false);
            } else if (part != null) {
                part.endSheet();
            }
        } else if (part != null) {
            finishPart(false);
        }
        if (part == null) {
            partNo++;
            partFile = dir.resolve("part-" + partNo + "." + writer.extension());
            part = writer.open(partFile, options);
            partSheetKey = sheet.key();
            sheetsInPart = 0;
        }
        String name = segment == 1 ? sheet.name() : sheet.name() + " (" + segment + ")";
        part.beginSheet(new Sheet(sheet.key(), name, sheet.columns(), sheet.notes()));
        sheetsInPart++;
    }

    private void finishPart(boolean last) {
        Part finished = part;
        try {
            finished.endSheet();
        } finally {
            finished.close();
        }
        part = null;
        String fileName = names.forPart(partSheetKey, partNo, partNo > 1 || !last, writer.extension());
        onPart.accept(new Finished(partNo, partFile, fileName, writer.contentType(), finished.facts()));
    }
}
