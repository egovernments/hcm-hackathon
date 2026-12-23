package org.egov.hcm.report.core.export;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import org.egov.hcm.report.core.export.ZipPackager.Entry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ZipPackagerTests {

    @TempDir
    Path dir;

    private Path file(String name, String content) throws IOException {
        return Files.writeString(dir.resolve(name), content);
    }

    private static List<String> names(Path zip) throws IOException {
        try (ZipFile file = new ZipFile(zip.toFile())) {
            return file.stream().map(ZipEntry::getName).toList();
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void threePartsRoundTripInOrder(boolean compress) throws IOException {
        List<Entry> entries = new ArrayList<>();
        for (int i = 1; i <= 3; i++) {
            entries.add(new Entry(file("src" + i + ".csv", "part " + i + "\n".repeat(i) + "é".repeat(1000)), "r_part" + i + ".csv"));
        }
        Path zip = dir.resolve("out.zip");
        long size = ZipPackager.pack(entries, zip, compress);
        assertThat(size).isEqualTo(Files.size(zip));
        assertThat(names(zip)).containsExactly("r_part1.csv", "r_part2.csv", "r_part3.csv");
        try (ZipFile file = new ZipFile(zip.toFile())) {
            for (int i = 1; i <= 3; i++) {
                ZipEntry entry = file.getEntry("r_part" + i + ".csv");
                assertThat(new String(file.getInputStream(entry).readAllBytes(), StandardCharsets.UTF_8))
                        .isEqualTo(Files.readString(entries.get(i - 1).file()));
            }
        }
    }

    @Test
    void hostileNamesCannotEscapeOrCollide() throws IOException {
        Path source = file("src.csv", "x");
        List<String> hostile = Arrays.asList("../x", "/etc/passwd", "..\\..\\win.ini", "a/../../b.csv", "", null, "..", "C:\\d\\e.csv",
                "nul\u0000l\r\n.csv", "x.csv", "X.csv", "x.csv");
        List<Entry> entries = hostile.stream().map(name -> new Entry(source, name)).toList();
        Path zip = dir.resolve("h.zip");
        ZipPackager.pack(entries, zip, true);
        List<String> names = names(zip);
        assertThat(names).hasSize(hostile.size());
        assertThat(names.stream().map(String::toLowerCase).distinct().count()).isEqualTo(names.size());
        assertThat(names).allSatisfy(n -> assertThat(n).doesNotContain("/", "\\", "..", "\u0000", "\r", "\n", ":").doesNotStartWith("."));
        assertThat(names).contains("x", "passwd", "win.ini", "b.csv", "e.csv", "file", "x.csv", "X_2.csv", "x_3.csv");
    }

    @Test
    void aLargeEntryIsStreamedWithoutGrowingTheHeap() throws IOException, NoSuchAlgorithmException {
        Path big = dir.resolve("big.csv");
        byte[] line = ("row,".repeat(24) + "end\r\n").getBytes(StandardCharsets.UTF_8);
        MessageDigest sent = MessageDigest.getInstance("SHA-256");
        try (OutputStream out = Files.newOutputStream(big)) {
            for (int i = 0; i < 1_000_000; i++) {
                out.write(line);
                sent.update(line);
            }
        }
        long before = HeapProbe.usedAfterGc();
        Path zip = dir.resolve("big.zip");
        long size = ZipPackager.pack(List.of(new Entry(big, "big.csv")), zip, true);
        long after = HeapProbe.usedAfterGc();
        assertThat(size).isLessThan(Files.size(big) / 10);
        assertThat(after - before).isLessThan(16L << 20);
        MessageDigest got = MessageDigest.getInstance("SHA-256");
        try (ZipFile file = new ZipFile(zip.toFile()); InputStream in = file.getInputStream(file.getEntry("big.csv"))) {
            byte[] buffer = new byte[1 << 16];
            for (int n; (n = in.read(buffer)) > 0; ) {
                got.update(buffer, 0, n);
            }
        }
        assertThat(HexFormat.of().formatHex(got.digest())).isEqualTo(HexFormat.of().formatHex(sent.digest()));
    }

    @Test
    void zipNameFollowsTheFileNameBase() {
        assertThat(FileNames.of("{templateCode}", Map.of("templateCode", "T"), false).zipName()).isEqualTo("T.zip");
    }
}
