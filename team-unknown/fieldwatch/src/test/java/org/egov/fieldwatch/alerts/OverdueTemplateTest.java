package org.egov.fieldwatch.alerts;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.config.OverdueProperties;
import org.junit.jupiter.api.Test;

class OverdueTemplateTest {
    @Test
    void timesAreWrittenInTheUnitThatSaysEnough() {
        assertThat(OverdueTemplate.length(Duration.ofSeconds(1))).isEqualTo("1 second");
        assertThat(OverdueTemplate.length(Duration.ofSeconds(90))).isEqualTo("1 minute");
        assertThat(OverdueTemplate.length(Duration.ofMinutes(119))).isEqualTo("119 minutes");
        assertThat(OverdueTemplate.length(Duration.ofHours(48))).isEqualTo("48 hours");
        assertThat(OverdueTemplate.length(Duration.ofDays(3))).isEqualTo("3 days");
    }

    @Test
    void withoutOtherSettingsTheTimesAreTheRealOnes() {
        OverdueProperties settings = TestSettings.get("fieldwatch.overdue", OverdueProperties.class);
        assertThat(settings.limit("high")).isEqualTo(Duration.ofHours(12));
        assertThat(settings.limit("medium")).isEqualTo(Duration.ofHours(24));
        assertThat(settings.limit("low")).isEqualTo(Duration.ofHours(48));
        assertThat(settings.levels()).containsExactly(2, 3);
    }
}
