package org.egov.fieldwatch.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.config.ConfigDataEnvironmentPostProcessor;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.StandardEnvironment;

/** FIELDWATCH_ENVIRONMENT decides between the times of the demo and those of a real campaign. */
class EnvironmentTest {
    private static TuningProperties.Review with(Map<String, Object> variables) {
        StandardEnvironment environment = new StandardEnvironment();
        environment.getPropertySources().addFirst(new MapPropertySource("test", variables));
        ConfigDataEnvironmentPostProcessor.applyTo(environment);
        return Binder.get(environment).bind("fieldwatch.tuning.review", TuningProperties.Review.class).get();
    }

    private static List<Duration> times(TuningProperties.Review review) {
        return List.of(review.high(), review.medium(), review.low());
    }

    @Test
    void aLaptopAndTheSandboxHaveTheShortTimes() {
        assertThat(times(with(Map.of()))).containsExactly(Duration.ofSeconds(30), Duration.ofMinutes(1), Duration.ofMinutes(2));
    }

    @Test
    void aRealCampaignHasHours() {
        TuningProperties.Review review = with(Map.of("FIELDWATCH_ENVIRONMENT", "production"));
        assertThat(times(review)).containsExactly(Duration.ofHours(12), Duration.ofHours(24), Duration.ofHours(48));
        assertThat(review.highClose()).isEqualTo(Duration.ofHours(12));
    }

    @Test
    void oneTimeCanStillBeSetByItself() {
        assertThat(times(with(Map.of("FIELDWATCH_ENVIRONMENT", "production", "FIELDWATCH_TUNING_REVIEW_HIGH", "6h"))))
                .containsExactly(Duration.ofHours(6), Duration.ofHours(24), Duration.ofHours(48));
    }
}
