package org.egov.hcm.report.core.export;

import java.io.IOException;
import java.nio.file.DirectoryIteratorException;
import java.nio.file.DirectoryStream;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.regex.Pattern;
import org.egov.hcm.report.error.ReportException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class ExportTemp {

    private static final Logger log = LoggerFactory.getLogger(ExportTemp.class);
    private static final Pattern RUN_DIR = Pattern.compile("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");

    private final Path root;

    public ExportTemp(ExportSettings settings) {
        this.root = settings.tempDir().toAbsolutePath().normalize();
    }

    public Path create() {
        try {
            Files.createDirectories(root);
            Path dir = root.resolve(UUID.randomUUID().toString());
            try {
                return Files.createDirectory(dir, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));
            } catch (UnsupportedOperationException e) {
                return Files.createDirectory(dir);
            }
        } catch (IOException e) {
            throw ReportWriter.failure();
        }
    }

    private static IllegalArgumentException refused() {
        return new IllegalArgumentException("only a run directory directly under the export temp root can be deleted");
    }

    public int deleteOlderThan(Duration age) {
        if (!Files.isDirectory(root)) {
            return 0;
        }
        Instant limit = Instant.now().minus(age);
        int deleted = 0;
        try (DirectoryStream<Path> dirs = Files.newDirectoryStream(root, dir -> RUN_DIR.matcher(dir.getFileName().toString()).matches()
                && Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)
                && Files.getLastModifiedTime(dir, LinkOption.NOFOLLOW_LINKS).toInstant().isBefore(limit))) {
            for (Path dir : dirs) {
                try {
                    delete(dir);
                    deleted++;
                } catch (ReportException e) {
                    log.warn("leftover directory={} not deleted code={}", dir.getFileName(), e.code());
                }
            }
        } catch (IOException | DirectoryIteratorException e) {
            throw ReportWriter.failure();
        }
        return deleted;
    }

    public void delete(Path dir) {
        try {
            Path abs = dir.toAbsolutePath().normalize();
            Path parent = abs.getParent();
            if (parent == null) {
                throw refused();
            }
            Path real = parent.toRealPath().resolve(abs.getFileName());
            if (!real.getParent().equals(root.toRealPath()) || Files.isSymbolicLink(real)) {
                throw refused();
            }
            Files.walkFileTree(real, new SimpleFileVisitor<>() {
                @Override
                public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException {
                    Files.delete(file);
                    return FileVisitResult.CONTINUE;
                }

                @Override
                public FileVisitResult postVisitDirectory(Path directory, IOException error) throws IOException {
                    if (error != null) {
                        throw error;
                    }
                    Files.delete(directory);
                    return FileVisitResult.CONTINUE;
                }
            });
        } catch (NoSuchFileException e) {
            return;
        } catch (IOException e) {
            throw ReportWriter.failure();
        }
    }
}
