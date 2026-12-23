package org.egov.hcm.report.core.export;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ExportTempTests {

    @TempDir
    Path base;

    private Path root;
    private Path outside;
    private ExportTemp temp;

    @BeforeEach
    void setUp() throws IOException {
        root = base.resolve("root");
        outside = Files.createDirectory(base.resolve("outside"));
        Files.writeString(outside.resolve("keep.txt"), "keep");
        temp = new ExportTemp(new ExportSettings(Map.of("default", 1.0), 1, root));
    }

    @Test
    void createsRunDirectoriesUnderTheRoot() {
        Path one = temp.create();
        Path two = temp.create();
        assertThat(one).isDirectory().isNotEqualTo(two);
        assertThat(one.getParent()).isEqualTo(root);
    }

    @Test
    void deletesARunDirectoryWithItsContent() throws IOException {
        Path run = temp.create();
        Files.createDirectories(run.resolve("a/b"));
        Files.writeString(run.resolve("a/b/f.csv"), "x");
        Files.writeString(run.resolve("g.csv"), "y");
        temp.delete(run);
        assertThat(run).doesNotExist();
        assertThat(root).isDirectory();
    }

    @Test
    void aLinkInsideIsRemovedButNotFollowed() throws IOException {
        Path run = temp.create();
        Files.createSymbolicLink(run.resolve("link"), outside);
        temp.delete(run);
        assertThat(run).doesNotExist();
        assertThat(outside.resolve("keep.txt")).exists();
    }

    @Test
    void refusesAnythingOutsideTheRoot() throws IOException {
        temp.create();
        Path link = Files.createSymbolicLink(root.resolve("sneaky"), outside);
        for (Path target : new Path[] {root, outside, root.resolve("../outside"), base, link}) {
            assertThatThrownBy(() -> temp.delete(target)).isInstanceOfAny(IllegalArgumentException.class, ReportException.class);
        }
        assertThat(outside.resolve("keep.txt")).exists();
        assertThat(root).isDirectory();
    }

    @Test
    void aRootReachedThroughALinkStillWorks() throws IOException {
        Path rootLink = Files.createSymbolicLink(base.resolve("root-link"), Files.createDirectories(root));
        ExportTemp viaLink = new ExportTemp(new ExportSettings(Map.of("default", 1.0), 1, rootLink));
        Path run = viaLink.create();
        Files.writeString(run.resolve("f.csv"), "x");
        viaLink.delete(run);
        assertThat(run).doesNotExist();
        assertThat(root).isDirectory();
    }

    @Test
    void aPathThroughALinkInsideARunDirectoryIsRefused() throws IOException {
        Path run = temp.create();
        Files.createSymbolicLink(run.resolve("link"), outside);
        Files.createDirectories(outside.resolve("sub"));
        Files.writeString(outside.resolve("sub/data.txt"), "keep");
        assertThatThrownBy(() -> temp.delete(run.resolve("link/sub"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> temp.delete(run.resolve("deeper"))).isInstanceOfAny(IllegalArgumentException.class, ReportException.class);
        assertThat(outside.resolve("sub/data.txt")).exists();
        assertThat(run).isDirectory();
    }

    @Test
    void onlyOldRunDirectoriesAreLeftovers() throws IOException {
        assertThat(temp.deleteOlderThan(Duration.ofHours(1))).isZero();
        Path fresh = temp.create();
        Path old = temp.create();
        Files.writeString(old.resolve("f.csv"), "x");
        Path other = Files.createDirectory(root.resolve("other"));
        Path link = Files.createSymbolicLink(root.resolve("00000000-0000-4000-8000-000000000001"), outside);
        FileTime past = FileTime.from(Instant.now().minus(Duration.ofHours(2)));
        for (Path dir : new Path[] {old, other, outside}) {
            Files.setLastModifiedTime(dir, past);
        }
        assertThat(temp.deleteOlderThan(Duration.ofHours(1))).isEqualTo(1);
        assertThat(old).doesNotExist();
        assertThat(fresh).isDirectory();
        assertThat(other).isDirectory();
        assertThat(link).isSymbolicLink();
        assertThat(outside.resolve("keep.txt")).exists();
    }

    @Test
    void aMissingDirectoryIsNothingToDo() {
        temp.create();
        temp.delete(root.resolve("not-there"));
    }

    @Test
    void failureIsNeutral() throws IOException {
        Path blocker = Files.writeString(base.resolve("blocker"), "x");
        ExportTemp broken = new ExportTemp(new ExportSettings(Map.of("default", 1.0), 1, blocker.resolve("sub")));
        assertThatThrownBy(broken::create).isInstanceOfSatisfying(ReportException.class, e -> {
            assertThat(e.code()).isEqualTo(ErrorCode.EXPORT_FAILED);
            assertThat(e.getMessage() + e.description()).doesNotContain("blocker");
        });
    }
}
