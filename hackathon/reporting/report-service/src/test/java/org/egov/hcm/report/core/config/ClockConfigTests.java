package org.egov.hcm.report.core.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class ClockConfigTests {

    @Test
    void theClockIsTheSystemClockUnlessAStartIsSet() {
        assertThat(Duration.between(new ClockConfig().clock("").instant(), Instant.now()).abs()).isLessThan(Duration.ofSeconds(5));
        assertThat(Duration.between(Instant.parse("2025-02-15T03:30:00Z"), new ClockConfig().clock("2025-02-15T09:00:00+05:30").instant()))
                .isBetween(Duration.ZERO, Duration.ofSeconds(5));
    }
}
