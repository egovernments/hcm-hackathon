package org.egov.fieldwatch.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.LocalTime;
import java.util.List;
import org.junit.jupiter.api.Test;

class SummaryPropertiesTest {
    private static boolean isOn(boolean enabled, List<LocalTime> times) {
        return new SummaryProperties(enabled, times, Duration.ofHours(6), 3, null).isOn();
    }

    @Test
    void withoutATimeThereIsNoSummarySoLowFlagsKeepTheirOwnEmail() {
        assertThat(isOn(true, List.of(LocalTime.of(7, 0)))).isTrue();
        assertThat(isOn(true, List.of())).isFalse();
        assertThat(isOn(true, null)).isFalse();
        assertThat(isOn(false, List.of(LocalTime.of(7, 0)))).isFalse();
    }
}
