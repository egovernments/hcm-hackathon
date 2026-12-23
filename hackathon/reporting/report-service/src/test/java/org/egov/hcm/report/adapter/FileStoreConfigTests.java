package org.egov.hcm.report.adapter;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.stream.Stream;
import org.egov.hcm.report.adapter.egovfilestore.EgovFileStore;
import org.egov.hcm.report.adapter.s3.S3FileStore;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class FileStoreConfigTests {

    static final String[] VALID = {"report.filestore.adapter=egov", "report.filestore.idle-timeout=5s", "report.filestore.retry.attempts=3",
            "report.filestore.retry.initial-delay=1s", "report.filestore.retry.multiplier=2",
            "report.filestore.egov.base-url=http://unused.invalid", "report.filestore.egov.upload-path=/u", "report.filestore.egov.download-path=/d",
            "report.filestore.egov.module=m", "report.filestore.egov.connect-timeout=1s",
            "report.filestore.s3.endpoint=http://unused.invalid", "report.filestore.s3.region=r", "report.filestore.s3.bucket=b",
            "report.filestore.s3.access-key=a", "report.filestore.s3.secret-key=s", "report.filestore.s3.connect-timeout=1s"};

    ApplicationContextRunner runner() {
        return new ApplicationContextRunner().withUserConfiguration(FileStoreConfig.class, EgovFileStore.class, S3FileStore.class);
    }

    @Test
    void validSettingsStart() {
        runner().withPropertyValues(VALID).run(ctx -> assertThat(ctx).hasNotFailed());
    }

    @Test
    void unsetAdapterStopsStartUp() {
        runner().withPropertyValues(VALID).withPropertyValues("report.filestore.adapter=").run(ctx -> {
            assertThat(ctx).hasFailed();
            assertThat(ctx.getStartupFailure()).hasStackTraceContaining("report.filestore");
        });
    }

    static Stream<Arguments> bad() {
        return Stream.of(
                Arguments.of("adapter=egov", "report.filestore.retry.multiplier=0.5", "report.filestore.retry.multiplier"),
                Arguments.of("adapter=egov", "report.filestore.retry.attempts=0", "report.filestore.retry.attempts"),
                Arguments.of("adapter=egov", "report.filestore.retry.initial-delay=0s", "report.filestore.retry.initial-delay"),
                Arguments.of("adapter=egov", "report.filestore.idle-timeout=0s", "report.filestore.idle-timeout"),
                Arguments.of("adapter=egov", "report.filestore.idle-timeout=", "idleTimeout"),
                Arguments.of("adapter=egov", "report.filestore.egov.connect-timeout=0s", "report.filestore.egov.connect-timeout"),
                Arguments.of("adapter=egov", "report.filestore.egov.connect-timeout=", "connectTimeout"),
                Arguments.of("adapter=s3", "report.filestore.s3.connect-timeout=-1s", "report.filestore.s3.connect-timeout"),
                Arguments.of("adapter=s3", "report.filestore.s3.connect-timeout=", "connectTimeout"));
    }

    @ParameterizedTest
    @MethodSource("bad")
    void badSettingStopsStartUpWithAClearMessage(String adapter, String setting, String expected) {
        runner().withPropertyValues(VALID).withPropertyValues("report.filestore." + adapter, setting).run(ctx -> {
            assertThat(ctx).hasFailed();
            assertThat(ctx.getStartupFailure()).hasStackTraceContaining(expected);
        });
    }
}
