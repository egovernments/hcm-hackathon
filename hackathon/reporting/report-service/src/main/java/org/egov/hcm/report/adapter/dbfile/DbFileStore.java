package org.egov.hcm.report.adapter.dbfile;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotNull;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.SequenceInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Enumeration;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import org.egov.hcm.report.adapter.FileStoreConfig;
import org.egov.hcm.report.adapter.Retries;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.FileStorePort;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.TransientDataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.unit.DataSize;
import org.springframework.validation.annotation.Validated;

@Component
@ConditionalOnProperty(name = "report.filestore.adapter", havingValue = "db")
@EnableConfigurationProperties(DbFileStore.Settings.class)
public class DbFileStore implements FileStorePort {

    private static final long MAX_CHUNK = DataSize.ofMegabytes(64).toBytes();

    @Validated
    @ConfigurationProperties("report.filestore.db")
    public record Settings(@NotNull DataSize chunkSize) {

        @AssertTrue(message = "report.filestore.db.chunk-size must be between 1 byte and 64 MB")
        public boolean isChunkSizeInRange() {
            return chunkSize == null || chunkSize.toBytes() >= 1 && chunkSize.toBytes() <= MAX_CHUNK;
        }
    }

    private final JdbcClient jdbc;
    private final TransactionTemplate transaction;
    private final int chunkSize;
    private final Retries.Runner retry;

    public DbFileStore(JdbcClient jdbc, PlatformTransactionManager transactions, Settings settings, FileStoreConfig.Settings common) {
        this.jdbc = jdbc;
        this.transaction = new TransactionTemplate(transactions);
        this.chunkSize = Math.toIntExact(settings.chunkSize().toBytes());
        this.retry = common.retry().runner(DbFileStore::transientFailure);
    }

    @Override
    public String put(String tenantId, Path file, String fileName, String contentType) {
        if (tenantId == null || tenantId.isBlank()) {
            throw new ReportException(ErrorCode.INVALID_REQUEST, "Invalid tenant", "The tenant id is not valid", Map.of());
        }
        return retry.run(() -> transaction.execute(status -> write(tenantId, file, fileName, contentType))).toString();
    }

    private UUID write(String tenantId, Path file, String fileName, String contentType) {
        UUID id = UUID.randomUUID();
        jdbc.sql("INSERT INTO report_file (id, tenant_id, file_name, content_type, chunks) VALUES (:id, :tenant, :name, :type, 0)")
                .param("id", id).param("tenant", tenantId).param("name", fileName).param("type", contentType).update();
        int chunks = 0;
        try (InputStream in = Files.newInputStream(file)) {
            for (byte[] data = in.readNBytes(chunkSize); data.length > 0; data = in.readNBytes(chunkSize)) {
                jdbc.sql("INSERT INTO report_file_chunk (file_id, seq, data) VALUES (:id, :seq, :data)")
                        .param("id", id).param("seq", chunks++).param("data", data).update();
            }
        } catch (IOException e) {
            throw unavailable();
        }
        jdbc.sql("UPDATE report_file SET chunks = :chunks WHERE id = :id").param("chunks", chunks).param("id", id).update();
        return id;
    }

    @Override
    public InputStream open(String tenantId, String reference) {
        UUID id = id(reference);
        int chunks = retry.run(() -> jdbc.sql("SELECT chunks FROM report_file WHERE id = :id AND tenant_id = :tenant")
                .param("id", id).param("tenant", tenantId).query(Integer.class).optional().orElseThrow(DbFileStore::notFound));
        var numbers = IntStream.range(0, chunks).iterator();
        return new SequenceInputStream(new Enumeration<>() {
            @Override
            public boolean hasMoreElements() {
                return numbers.hasNext();
            }

            @Override
            public InputStream nextElement() {
                return new ByteArrayInputStream(chunk(id, numbers.next()));
            }
        });
    }

    private byte[] chunk(UUID id, int seq) {
        return retry.run(() -> jdbc.sql("SELECT data FROM report_file_chunk WHERE file_id = :id AND seq = :seq")
                .param("id", id).param("seq", seq).query((rs, row) -> rs.getBytes(1)).optional().orElseThrow(DbFileStore::notFound));
    }

    @Override
    public void delete(String tenantId, String reference) {
        UUID id = id(reference);
        retry.run(() -> jdbc.sql("DELETE FROM report_file WHERE id = :id AND tenant_id = :tenant")
                .param("id", id).param("tenant", tenantId).update());
    }

    @Override
    public int deleteUnreferenced(Duration olderThan) {
        return retry.run(() -> jdbc.sql("DELETE FROM report_file WHERE created_at < now() - make_interval(secs => CAST(:age AS double precision)) "
                        + "AND id::text NOT IN (SELECT f ->> 'storeRef' FROM report_run, jsonb_array_elements(files) f WHERE f ->> 'storeRef' IS NOT NULL)")
                .param("age", olderThan.toSeconds()).update());
    }

    private static UUID id(String reference) {
        try {
            UUID id = UUID.fromString(reference == null ? "" : reference);
            if (id.toString().equals(reference)) {
                return id;
            }
        } catch (IllegalArgumentException e) {
            throw notFound();
        }
        throw notFound();
    }

    private static ReportException notFound() {
        return new ReportException(ErrorCode.NOT_FOUND, "File not found", "The stored file does not exist", Map.of());
    }

    private static ReportException unavailable() {
        return new ReportException(ErrorCode.FILESTORE_UNAVAILABLE, "File store unavailable", "The file store did not accept the request", Map.of());
    }

    private static boolean transientFailure(Throwable t) {
        return t instanceof TransientDataAccessException || t instanceof DataAccessResourceFailureException
                || t instanceof CannotCreateTransactionException;
    }
}
