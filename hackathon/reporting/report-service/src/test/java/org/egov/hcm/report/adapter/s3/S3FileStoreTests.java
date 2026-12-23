package org.egov.hcm.report.adapter.s3;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.egov.hcm.report.adapter.FileStoreConfig;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.containers.MinIOContainer;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;

@Testcontainers
class S3FileStoreTests {

    static final String IMAGE = "cleanstart/minio@sha256:1efb30c7e966e4de481426c3dac7e2e7b690beed83f7e5a60ae42a4ba0d7093e";
    static final String BUCKET = "exports";
    static final String TENANT = "tenant.a";

    @Container
    static final MinIOContainer MINIO = new MinIOContainer(DockerImageName.parse(IMAGE).asCompatibleSubstituteFor("minio/minio")).withTmpFs(Map.of("/data", "rw"));

    @TempDir
    Path dir;

    @BeforeAll
    static void createBucket() {
        try (S3Client admin = S3Client.builder().endpointOverride(URI.create(MINIO.getS3URL())).region(Region.of("test-region"))
                .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create(MINIO.getUserName(), MINIO.getPassword())))
                .forcePathStyle(true).httpClientBuilder(UrlConnectionHttpClient.builder()).build()) {
            admin.createBucket(r -> r.bucket(BUCKET));
        }
    }

    static S3FileStore store(String endpoint, int attempts, Duration delay) {
        return store(endpoint, attempts, delay, Duration.ofSeconds(10));
    }

    static S3FileStore store(String endpoint, int attempts, Duration delay, Duration idle) {
        var retry = new FileStoreConfig.Retry(attempts, delay, 2.0);
        var common = new FileStoreConfig.Settings(FileStoreConfig.Settings.Adapter.s3, idle, retry);
        var s3 = new S3FileStore.Settings(endpoint, "test-region", BUCKET, MINIO.getUserName(), MINIO.getPassword(), true, "reports", Duration.ofSeconds(2));
        return new S3FileStore(s3, common);
    }

    Path randomFile(int megabytes) throws Exception {
        byte[] bytes = new byte[megabytes * 1024 * 1024];
        new Random(7).nextBytes(bytes);
        return Files.write(dir.resolve("export-secret-name.csv"), bytes);
    }

    static String sha(InputStream in) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (in) {
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) {
                md.update(buf, 0, n);
            }
        }
        return HexFormat.of().formatHex(md.digest());
    }

    @Test
    void putThenOpenReturnsTheSameBytesAndTheReferenceHidesTheFileName() throws Exception {
        S3FileStore store = store(MINIO.getS3URL(), 3, Duration.ofMillis(50));
        Path file = randomFile(6);
        String reference = store.put(TENANT, file, "export-secret-name.csv", "text/csv");
        assertThat(reference).doesNotContain("export-secret-name").startsWith("reports/" + TENANT + "/");
        assertThat(sha(store.open(TENANT, reference))).isEqualTo(sha(Files.newInputStream(file)));
    }

    @Test
    void deleteRemovesTheObject() throws Exception {
        S3FileStore store = store(MINIO.getS3URL(), 3, Duration.ofMillis(50));
        String reference = store.put(TENANT, randomFile(1), "a.csv", "text/csv");
        store.delete(TENANT, reference);
        assertThatThrownBy(() -> store.open(TENANT, reference)).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.NOT_FOUND);
    }

    @Test
    void missingObjectIsNotRetried() {
        S3FileStore store = store(MINIO.getS3URL(), 3, Duration.ofSeconds(3));
        long start = System.nanoTime();
        assertThatThrownBy(() -> store.open(TENANT, "reports/" + TENANT + "/absent")).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.NOT_FOUND);
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(2));
    }

    @Test
    void anotherTenantCannotOpenTheReference() throws Exception {
        S3FileStore store = store(MINIO.getS3URL(), 3, Duration.ofMillis(50));
        String reference = store.put(TENANT, randomFile(1), "a.csv", "text/csv");
        assertThatThrownBy(() -> store.open("tenant.b", reference)).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.NOT_FOUND);
    }

    @Test
    void unavailableStoreIsAttemptedTheConfiguredTimesThenFails() throws Exception {
        try (Upstream up = new Upstream(503, 0)) {
            S3FileStore store = store(up.url(), 4, Duration.ofMillis(20));
            Path file = randomFile(1);
            assertThatThrownBy(() -> store.put(TENANT, file, "a.csv", "text/csv")).isInstanceOf(ReportException.class)
                    .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.FILESTORE_UNAVAILABLE);
            assertThat(up.calls.get()).isEqualTo(4);
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {400, 403})
    void nonTransientErrorIsTriedOnce(int status) throws Exception {
        try (Upstream up = new Upstream(status, 0)) {
            S3FileStore store = store(up.url(), 4, Duration.ofMillis(20));
            Path file = randomFile(1);
            assertThatThrownBy(() -> store.put(TENANT, file, "a.csv", "text/csv")).isInstanceOf(ReportException.class)
                    .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.FILESTORE_UNAVAILABLE);
            assertThat(up.calls.get()).isEqualTo(1);
        }
    }

    @Test
    void backoffWaitsBetweenAttempts() throws Exception {
        try (Upstream up = new Upstream(503, 0)) {
            S3FileStore store = store(up.url(), 3, Duration.ofMillis(200));
            Path file = randomFile(1);
            long start = System.nanoTime();
            assertThatThrownBy(() -> store.put(TENANT, file, "a.csv", "text/csv")).isInstanceOf(ReportException.class);
            assertThat(Duration.ofNanos(System.nanoTime() - start)).isGreaterThanOrEqualTo(Duration.ofMillis(580));
        }
    }

    @Test
    void stalledStoreFailsAfterTheIdleTimeoutAndIsRetried() throws Exception {
        try (Upstream up = new Upstream(200, 1500)) {
            S3FileStore store = store(up.url(), 2, Duration.ofMillis(20), Duration.ofMillis(500));
            Path file = randomFile(1);
            assertThatThrownBy(() -> store.put(TENANT, file, "a.csv", "text/csv")).isInstanceOf(ReportException.class)
                    .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.FILESTORE_UNAVAILABLE);
            assertThat(up.calls.get()).isEqualTo(2);
        }
    }

    @Test
    void transferLongerThanTheIdleTimeoutSucceeds() throws Exception {
        S3FileStore store = store(MINIO.getS3URL(), 1, Duration.ofMillis(20), Duration.ofMillis(800));
        Path file = randomFile(40);
        String reference = store.put(TENANT, file, "big.csv", "text/csv");
        assertThat(sha(store.open(TENANT, reference))).isEqualTo(sha(Files.newInputStream(file)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"reports/tenant.a/../tenant.b/00000000-0000-4000-8000-000000000000", "/abs/00000000-0000-4000-8000-000000000000",
            "other/tenant.a/00000000-0000-4000-8000-000000000000", "reports/tenant.a/00000000-0000-4000-8000-000000000000/x",
            "reports/tenant.a/00000000-0000-4000-8000-00000000000A", "reports/tenant.a/not-a-uuid"})
    void aReferenceThatIsNotOurKeyIsNotFoundWithoutCallingTheStore(String reference) throws Exception {
        try (Upstream up = new Upstream(200, 0)) {
            S3FileStore store = store(up.url(), 3, Duration.ofMillis(20));
            assertThatThrownBy(() -> store.open(TENANT, reference)).isInstanceOf(ReportException.class)
                    .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.NOT_FOUND);
            assertThatThrownBy(() -> store.delete(TENANT, reference)).isInstanceOf(ReportException.class);
            assertThat(up.calls.get()).isZero();
        }
    }

    static final class Upstream implements AutoCloseable {

        final AtomicInteger calls = new AtomicInteger();
        final HttpServer server;

        Upstream(int status, long stallMillis) throws Exception {
            server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.setExecutor(Executors.newCachedThreadPool());
            server.createContext("/", exchange -> {
                calls.incrementAndGet();
                exchange.getRequestBody().readAllBytes();
                try {
                    Thread.sleep(stallMillis);
                    exchange.sendResponseHeaders(status, -1);
                } catch (Exception ignored) {
                } finally {
                    exchange.close();
                }
            });
            server.start();
        }

        String url() {
            return "http://" + server.getAddress().getAddress().getHostAddress() + ":" + server.getAddress().getPort();
        }

        @Override
        public void close() {
            server.stop(0);
        }
    }
}
