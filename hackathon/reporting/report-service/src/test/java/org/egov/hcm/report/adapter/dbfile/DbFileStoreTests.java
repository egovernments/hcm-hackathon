package org.egov.hcm.report.adapter.dbfile;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Random;
import java.util.UUID;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.egov.hcm.report.TestContainersConfig;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest(properties = {"report.filestore.adapter=db", "report.filestore.db.chunk-size=1KB"})
@Import(TestContainersConfig.class)
class DbFileStoreTests {

    private static final String TENANT = "tenant.a";

    @Autowired
    DbFileStore store;

    @Autowired
    JdbcClient jdbc;

    @TempDir
    Path dir;

    private String put(byte[] content) throws Exception {
        Path file = Files.write(dir.resolve(UUID.randomUUID().toString()), content);
        return store.put(TENANT, file, "report.xlsx", "application/octet-stream");
    }

    private static byte[] random(int size) {
        byte[] content = new byte[size];
        new Random(7).nextBytes(content);
        return content;
    }

    private long chunks(String reference) {
        return jdbc.sql("SELECT count(*) FROM report_file_chunk WHERE file_id = :id").param("id", UUID.fromString(reference))
                .query(Long.class).single();
    }

    private static void assertNotFound(ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ReportException.class,
                e -> assertThat(e.code()).isEqualTo(ErrorCode.NOT_FOUND));
    }

    @Test
    void aFileOfSeveralChunksComesBackUnchanged() throws Exception {
        for (int size : new int[] {0, 1, 1024, 2048, 5000}) {
            byte[] content = random(size);
            String reference = put(content);
            assertThat(chunks(reference)).isEqualTo((size + 1023) / 1024);
            try (InputStream in = store.open(TENANT, reference)) {
                assertThat(in.readAllBytes()).isEqualTo(content);
            }
        }
    }

    @Test
    void anotherTenantAndUnknownReferencesAreNotFound() throws Exception {
        String reference = put(random(10));
        assertNotFound(() -> store.open("tenant.b", reference));
        assertNotFound(() -> store.open(TENANT, UUID.randomUUID().toString()));
        assertNotFound(() -> store.open(TENANT, "../" + reference));
        assertNotFound(() -> store.open(TENANT, null));
        store.delete("tenant.b", reference);
        assertThat(chunks(reference)).isEqualTo(1);
    }

    @Test
    void deleteRemovesTheChunks() throws Exception {
        String reference = put(random(3000));
        store.delete(TENANT, reference);
        assertThat(chunks(reference)).isZero();
        assertNotFound(() -> store.open(TENANT, reference));
        store.delete(TENANT, reference);
    }

    @Test
    void onlyOldFilesOfNoRunAreLeftovers() throws Exception {
        String fresh = put(random(10));
        String lost = put(random(3000));
        String kept = put(random(10));
        jdbc.sql("UPDATE report_file SET created_at = now() - interval '2 hours' WHERE id IN (:ids)")
                .param("ids", List.of(UUID.fromString(lost), UUID.fromString(kept))).update();
        jdbc.sql("""
                INSERT INTO report_run (id, tenant_id, context_id, scope_key, owner_uuid, role_code, spec, trigger_type, format,
                    locale, timezone, status, idempotency_key, request_hash, created_at, files)
                VALUES (:id, :tenant, 'CTX-A', 'scope', :id, 'ROLE_A', '{}', 'USER', 'CSV', 'en_IN', 'UTC', 'COMPLETED', 'key-files0001', 'hash',
                    now(), CAST(:files AS jsonb))
                """).param("id", UUID.randomUUID()).param("tenant", TENANT)
                .param("files", "[{\"part\":1,\"storeRef\":\"" + kept + "\"},{\"part\":2}]").update();
        assertThat(store.deleteUnreferenced(Duration.ofHours(1))).isEqualTo(1);
        assertThat(chunks(lost)).isZero();
        assertThat(chunks(kept)).isEqualTo(1);
        assertThat(chunks(fresh)).isEqualTo(1);
    }

    @Test
    void aFailedPutLeavesNothingBehind() {
        long before = jdbc.sql("SELECT count(*) FROM report_file").query(Long.class).single();
        assertThatThrownBy(() -> store.put(TENANT, dir.resolve("missing"), "report.csv", "text/csv"))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.FILESTORE_UNAVAILABLE));
        assertThat(jdbc.sql("SELECT count(*) FROM report_file").query(Long.class).single()).isEqualTo(before);
    }
}
