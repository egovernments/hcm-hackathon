package org.egov.hcm.report.adapter.s3;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.io.InputStream;
import java.net.URI;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.adapter.FileStoreConfig;
import org.egov.hcm.report.adapter.Retries;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.FileStorePort;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import org.springframework.validation.annotation.Validated;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.checksums.RequestChecksumCalculation;
import software.amazon.awssdk.core.checksums.ResponseChecksumValidation;
import software.amazon.awssdk.core.exception.SdkClientException;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.awscore.retry.AwsRetryStrategy;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.S3Exception;

@Component
@ConditionalOnProperty(name = "report.filestore.adapter", havingValue = "s3")
@EnableConfigurationProperties(S3FileStore.Settings.class)
public class S3FileStore implements FileStorePort, AutoCloseable {

    @Validated
    @ConfigurationProperties("report.filestore.s3")
    public record Settings(@NotBlank String endpoint, @NotBlank String region, @NotBlank String bucket,
                           @NotBlank String accessKey, @NotBlank String secretKey, boolean pathStyle,
                           String keyPrefix, @NotNull Duration connectTimeout) {

        @AssertTrue(message = "report.filestore.s3.connect-timeout must be a positive duration")
        public boolean isConnectTimeoutPositive() {
            return Retries.positive(connectTimeout);
        }

        @Override
        public String toString() {
            return "S3FileStore.Settings";
        }
    }

    private final S3Client s3;
    private final String bucket;
    private final String prefix;
    private final Retries.Runner retry;

    public S3FileStore(Settings settings, FileStoreConfig.Settings common) {
        this.retry = common.retry().runner(S3FileStore::transientFailure);
        this.bucket = settings.bucket();
        this.prefix = settings.keyPrefix() == null || settings.keyPrefix().isBlank() ? "" : settings.keyPrefix().replaceAll("/+$", "") + "/";
        this.s3 = S3Client.builder()
                .endpointOverride(URI.create(settings.endpoint()))
                .region(Region.of(settings.region()))
                .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create(settings.accessKey(), settings.secretKey())))
                .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(settings.pathStyle()).build())
                .requestChecksumCalculation(RequestChecksumCalculation.WHEN_REQUIRED)
                .responseChecksumValidation(ResponseChecksumValidation.WHEN_REQUIRED)
                .httpClientBuilder(UrlConnectionHttpClient.builder()
                        .connectionTimeout(settings.connectTimeout())
                        .socketTimeout(common.idleTimeout()))
                .overrideConfiguration(o -> o.retryStrategy(AwsRetryStrategy.doNotRetry()))
                .build();
    }

    @Override
    public String put(String tenantId, Path file, String fileName, String contentType) {
        String key = keyPrefix(tenantId) + UUID.randomUUID();
        retry.run(() -> s3.putObject(r -> r.bucket(bucket).key(key).contentType(contentType), RequestBody.fromFile(file)));
        return key;
    }

    @Override
    public InputStream open(String tenantId, String reference) {
        String key = owned(tenantId, reference);
        return retry.run(() -> {
            try {
                return s3.getObject(r -> r.bucket(bucket).key(key));
            } catch (NoSuchKeyException e) {
                throw new ReportException(ErrorCode.NOT_FOUND, "File not found", "The stored file does not exist", Map.of());
            }
        });
    }

    @Override
    public void delete(String tenantId, String reference) {
        String key = owned(tenantId, reference);
        retry.run(() -> s3.deleteObject(r -> r.bucket(bucket).key(key)));
    }

    @Override
    public void close() {
        s3.close();
    }

    private String keyPrefix(String tenantId) {
        if (tenantId == null || tenantId.isBlank() || tenantId.contains("/")) {
            throw new ReportException(ErrorCode.INVALID_REQUEST, "Invalid tenant", "The tenant id is not valid", Map.of());
        }
        return prefix + tenantId + "/";
    }

    private String owned(String tenantId, String reference) {
        String prefix = keyPrefix(tenantId);
        if (reference == null || !reference.startsWith(prefix) || !canonicalUuid(reference.substring(prefix.length()))) {
            throw new ReportException(ErrorCode.NOT_FOUND, "File not found", "The stored file does not exist", Map.of());
        }
        return reference;
    }

    private static boolean canonicalUuid(String value) {
        try {
            return UUID.fromString(value).toString().equals(value);
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static boolean transientFailure(Throwable t) {
        if (t instanceof S3Exception s) {
            return s.statusCode() >= 500 || s.statusCode() == 429 || s.statusCode() == 408;
        }
        return t instanceof SdkClientException;
    }
}
