package org.egov.hcm.report.adapter.egovfilestore;

import static com.github.tomakehurst.wiremock.client.WireMock.aMultipart;
import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Random;
import org.egov.hcm.report.adapter.FileStoreConfig;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.FileStorePort;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class EgovFileStoreTests {

    static final String TENANT = "tenant.a";
    static WireMockServer server;

    @TempDir
    Path dir;

    @BeforeAll
    static void start() {
        server = new WireMockServer(WireMockConfiguration.options().dynamicPort().bindAddress("127.0.0.1"));
        server.start();
    }

    @AfterAll
    static void stop() {
        server.stop();
    }

    @BeforeEach
    void reset() {
        server.resetAll();
    }

    static EgovFileStore store(int attempts) {
        return store(attempts, Duration.ofMillis(20), Duration.ofSeconds(10));
    }

    static EgovFileStore store(int attempts, Duration delay, Duration idle) {
        var retry = new FileStoreConfig.Retry(attempts, delay, 2.0);
        var common = new FileStoreConfig.Settings(FileStoreConfig.Settings.Adapter.egov, idle, retry);
        var egov = new EgovFileStore.Settings(server.baseUrl(), "/filestore/v1/files", "/filestore/v1/files/id", "report-module", Duration.ofSeconds(2));
        return new EgovFileStore(egov, common);
    }

    @Test
    void uploadSendsTheFormFieldsAndReturnsTheStoredId() throws Exception {
        server.stubFor(post(urlPathEqualTo("/filestore/v1/files"))
                .willReturn(aResponse().withHeader("Content-Type", "application/json").withBody("{\"files\":[{\"fileStoreId\":\"id-1\",\"tenantId\":\"" + TENANT + "\"}]}")));
        Path file = Files.writeString(dir.resolve("temp-name.csv"), "a,b\n1,2\n");

        String reference = store(3).put(TENANT, file, "Report.csv", "text/csv");

        assertThat(reference).isEqualTo("id-1");
        server.verify(1, postRequestedFor(urlPathEqualTo("/filestore/v1/files"))
                .withRequestBodyPart(aMultipart().withName("tenantId").withBody(equalTo(TENANT)).build())
                .withRequestBodyPart(aMultipart().withName("module").withBody(equalTo("report-module")).build())
                .withRequestBodyPart(aMultipart().withName("file").withHeader("Content-Disposition", com.github.tomakehurst.wiremock.client.WireMock.containing("filename=\"Report.csv\""))
                        .withHeader("Content-Type", equalTo("text/csv")).withBody(equalTo("a,b\n1,2\n")).build()));
    }

    @Test
    void downloadStreamsTheBytes() throws Exception {
        byte[] bytes = new byte[4 * 1024 * 1024];
        new Random(3).nextBytes(bytes);
        server.stubFor(get(urlPathEqualTo("/filestore/v1/files/id")).withQueryParam("tenantId", equalTo(TENANT)).withQueryParam("fileStoreId", equalTo("id-1"))
                .willReturn(aResponse().withBody(bytes)));

        try (var in = store(3).open(TENANT, "id-1")) {
            assertThat(in.readAllBytes()).isEqualTo(bytes);
        }
    }

    @Test
    void serverErrorIsRetriedTheConfiguredTimesThenFails() throws Exception {
        server.stubFor(post(urlPathEqualTo("/filestore/v1/files")).willReturn(aResponse().withStatus(503)));
        server.stubFor(get(urlPathEqualTo("/filestore/v1/files/id")).willReturn(aResponse().withStatus(500)));
        FileStorePort store = store(3);
        Path file = Files.writeString(dir.resolve("x.csv"), "a");

        assertThatThrownBy(() -> store.put(TENANT, file, "x.csv", "text/csv")).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.FILESTORE_UNAVAILABLE);
        assertThatThrownBy(() -> store.open(TENANT, "id-1")).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.FILESTORE_UNAVAILABLE);
        server.verify(3, postRequestedFor(urlPathEqualTo("/filestore/v1/files")));
        server.verify(3, getRequestedFor(urlPathEqualTo("/filestore/v1/files/id")));
    }

    @ParameterizedTest
    @ValueSource(ints = {400, 403, 404})
    void clientErrorOnDownloadIsNotRetried(int status) {
        server.stubFor(get(urlPathEqualTo("/filestore/v1/files/id")).willReturn(aResponse().withStatus(status)));

        assertThatThrownBy(() -> store(3).open(TENANT, "id-1")).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(status == 404 ? ErrorCode.NOT_FOUND : ErrorCode.FILESTORE_UNAVAILABLE);
        server.verify(1, getRequestedFor(urlPathEqualTo("/filestore/v1/files/id")));
    }

    @Test
    void slowButSteadyDownloadLongerThanTheIdleTimeoutArrivesIntact() throws Exception {
        byte[] bytes = new byte[1024 * 1024];
        new Random(5).nextBytes(bytes);
        server.stubFor(get(urlPathEqualTo("/filestore/v1/files/id")).willReturn(aResponse().withBody(bytes).withChunkedDribbleDelay(5, 3000)));

        long start = System.nanoTime();
        try (var in = store(1, Duration.ofMillis(20), Duration.ofSeconds(1)).open(TENANT, "id-1")) {
            assertThat(in.readAllBytes()).isEqualTo(bytes);
        }
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isGreaterThan(Duration.ofSeconds(2));
    }

    @Test
    void stalledServerFailsAfterTheIdleTimeoutAndIsRetried() {
        server.stubFor(get(urlPathEqualTo("/filestore/v1/files/id")).willReturn(aResponse().withFixedDelay(2500)));

        assertThatThrownBy(() -> store(2, Duration.ofMillis(20), Duration.ofSeconds(1)).open(TENANT, "id-1")).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.FILESTORE_UNAVAILABLE);
        server.verify(2, getRequestedFor(urlPathEqualTo("/filestore/v1/files/id")));
    }

    @ParameterizedTest
    @ValueSource(ints = {400, 403})
    void clientErrorOnUploadIsNotRetried(int status) throws Exception {
        server.stubFor(post(urlPathEqualTo("/filestore/v1/files")).willReturn(aResponse().withStatus(status)));
        Path file = Files.writeString(dir.resolve("x.csv"), "a");

        assertThatThrownBy(() -> store(3).put(TENANT, file, "x.csv", "text/csv")).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.FILESTORE_UNAVAILABLE);
        server.verify(1, postRequestedFor(urlPathEqualTo("/filestore/v1/files")));
    }

    @Test
    void backoffWaitsBetweenAttempts() {
        server.stubFor(get(urlPathEqualTo("/filestore/v1/files/id")).willReturn(aResponse().withStatus(503)));

        long start = System.nanoTime();
        assertThatThrownBy(() -> store(3, Duration.ofMillis(200), Duration.ofSeconds(5)).open(TENANT, "id-1")).isInstanceOf(ReportException.class);
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isGreaterThanOrEqualTo(Duration.ofMillis(580));
    }

    @Test
    void deleteDoesNothing() {
        store(3).delete(TENANT, "id-1");

        assertThat(server.getAllServeEvents()).isEmpty();
    }

    @Test
    void onlyTheChosenAdapterIsCreated() {
        new ApplicationContextRunner()
                .withUserConfiguration(EgovFileStore.class, org.egov.hcm.report.adapter.s3.S3FileStore.class, FileStoreConfig.class)
                .withPropertyValues("report.filestore.adapter=egov", "report.filestore.retry.attempts=1", "report.filestore.retry.initial-delay=1s",
                        "report.filestore.retry.multiplier=1", "report.filestore.idle-timeout=1s",
                        "report.filestore.egov.base-url=" + server.baseUrl(), "report.filestore.egov.upload-path=/u",
                        "report.filestore.egov.download-path=/d", "report.filestore.egov.module=m", "report.filestore.egov.connect-timeout=1s")
                .run(ctx -> {
                    assertThat(ctx).hasNotFailed();
                    assertThat(ctx).hasSingleBean(FileStorePort.class).hasSingleBean(EgovFileStore.class);
                });
    }
}
