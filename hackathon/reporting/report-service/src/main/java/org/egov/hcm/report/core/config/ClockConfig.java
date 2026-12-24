package org.egov.hcm.report.core.config;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class ClockConfig {

    private static final Logger log = LoggerFactory.getLogger(ClockConfig.class);

    /** {@code start} is for demonstrations on a campaign that is over: the service runs as if it began at that time. */
    @Bean
    public Clock clock(@Value("${report.clock.start:}") String start) {
        Clock system = Clock.systemUTC();
        if (start.isBlank()) {
            return system;
        }
        log.warn("report.clock.start is set, the service is not on real time start={}", start);
        return Clock.offset(system, Duration.between(Instant.now(), OffsetDateTime.parse(start).toInstant()));
    }
}
