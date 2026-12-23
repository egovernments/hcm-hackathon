package org.egov.hcm.report.core.export;

import java.io.IOException;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.UUID;
import org.springframework.stereotype.Component;

@Component
public class ExportTemp {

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
