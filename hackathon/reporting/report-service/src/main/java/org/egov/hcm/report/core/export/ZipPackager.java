package org.egov.hcm.report.core.export;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

public final class ZipPackager {

    public static final String CONTENT_TYPE = "application/zip";

    public record Entry(Path file, String name) {
    }

    private ZipPackager() {
    }

    public static long pack(List<Entry> entries, Path target, boolean compress) {
        Set<String> used = new HashSet<>();
        try (OutputStream out = Files.newOutputStream(target); ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.setLevel(compress ? Deflater.DEFAULT_COMPRESSION : Deflater.NO_COMPRESSION);
            for (Entry entry : entries) {
                zip.putNextEntry(new ZipEntry(unique(entry.name(), used)));
                try (InputStream in = Files.newInputStream(entry.file())) {
                    in.transferTo(zip);
                }
                zip.closeEntry();
            }
        } catch (IOException e) {
            throw ReportWriter.failure();
        }
        try {
            return Files.size(target);
        } catch (IOException e) {
            throw ReportWriter.failure();
        }
    }

    static String entryName(String requested) {
        String name = requested == null ? "" : requested;
        name = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
        name = FileNames.safe(name, FileNames.MAX_NAME);
        return name.isEmpty() ? "file" : name;
    }

    private static String unique(String requested, Set<String> used) {
        String name = entryName(requested);
        String candidate = name;
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String extension = dot > 0 ? name.substring(dot) : "";
        for (int n = 2; !used.add(candidate.toLowerCase(Locale.ROOT)); n++) {
            candidate = stem + "_" + n + extension;
        }
        return candidate;
    }
}
