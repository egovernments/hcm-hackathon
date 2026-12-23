package org.egov.hcm.report.adapter.egovfilestore;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.adapter.FileStoreConfig;
import org.egov.hcm.report.adapter.Retries;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.FileStorePort;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.client.ClientHttpResponse;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.http.client.MultipartBodyBuilder;
import org.springframework.stereotype.Component;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;

@Component
@ConditionalOnProperty(name = "report.filestore.adapter", havingValue = "egov")
@EnableConfigurationProperties(EgovFileStore.Settings.class)
public class EgovFileStore implements FileStorePort {

    @Validated
    @ConfigurationProperties("report.filestore.egov")
    public record Settings(@NotBlank String baseUrl, @NotBlank String uploadPath, @NotBlank String downloadPath,
                           @NotBlank String module, @NotNull Duration connectTimeout) {

        @AssertTrue(message = "report.filestore.egov.connect-timeout must be a positive duration")
        public boolean isConnectTimeoutPositive() {
            return Retries.positive(connectTimeout);
        }
    }

    record Uploaded(List<Stored> files) {
    }

    record Stored(String fileStoreId) {
    }

    private static final class TransientStatus extends RuntimeException {
    }

    private final RestClient http;
    private final Settings settings;
    private final Retries.Runner retry;

    public EgovFileStore(Settings settings, FileStoreConfig.Settings common) {
        this.settings = settings;
        this.retry = common.retry().runner(EgovFileStore::transientFailure);
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(settings.connectTimeout());
        factory.setReadTimeout(common.idleTimeout());
        this.http = RestClient.builder().baseUrl(settings.baseUrl()).requestFactory(factory).build();
    }

    @Override
    public String put(String tenantId, Path file, String fileName, String contentType) {
        return retry.run(() -> {
            MultipartBodyBuilder form = new MultipartBodyBuilder();
            form.part("tenantId", tenantId);
            form.part("module", settings.module());
            form.part("file", new FileSystemResource(file)).filename(fileName).contentType(MediaType.parseMediaType(contentType));
            Uploaded uploaded = http.post().uri(settings.uploadPath()).contentType(MediaType.MULTIPART_FORM_DATA).body(form.build())
                    .exchange((req, res) -> {
                        check(res);
                        return res.bodyTo(Uploaded.class);
                    });
            if (uploaded == null || uploaded.files() == null || uploaded.files().isEmpty() || uploaded.files().getFirst().fileStoreId() == null) {
                throw unavailable();
            }
            return uploaded.files().getFirst().fileStoreId();
        });
    }

    @Override
    public InputStream open(String tenantId, String reference) {
        return retry.run(() -> http.get()
                .uri(u -> u.path(settings.downloadPath()).queryParam("tenantId", tenantId).queryParam("fileStoreId", reference).build())
                .exchange((req, res) -> {
                    try {
                        check(res);
                    } catch (RuntimeException e) {
                        res.close();
                        throw e;
                    }
                    return res.getBody();
                }, false));
    }

    @Override
    public void delete(String tenantId, String reference) {
    }

    private static void check(ClientHttpResponse res) throws IOException {
        HttpStatusCode status = res.getStatusCode();
        if (status.is2xxSuccessful()) {
            return;
        }
        if (status.value() == 404) {
            throw new ReportException(ErrorCode.NOT_FOUND, "File not found", "The stored file does not exist", Map.of());
        }
        if (status.is5xxServerError() || status.value() == 429 || status.value() == 408) {
            throw new TransientStatus();
        }
        throw unavailable();
    }

    private static ReportException unavailable() {
        return new ReportException(ErrorCode.FILESTORE_UNAVAILABLE, "File store unavailable", "The file store did not accept the request", Map.of());
    }

    private static boolean transientFailure(Throwable t) {
        return t instanceof TransientStatus || t instanceof ResourceAccessException;
    }
}
