package org.egov.calendar.service;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

/**
 * Runs the re-check every night (calendar.recheck-cron, in calendar.timezone), so stages follow the dates and
 * finished campaigns' flags close; and once at startup when calendar.recheck-on-startup is true (demo data).
 */
@Slf4j
@Configuration
@EnableScheduling
@RequiredArgsConstructor
@ConditionalOnProperty(name = "calendar.recheck-enabled", havingValue = "true", matchIfMissing = true)
public class RecheckScheduler implements ApplicationRunner {

    private final RecheckService recheckService;
    private final org.springframework.core.env.Environment environment;

    @Scheduled(cron = "${calendar.recheck-cron:0 30 1 * * *}", zone = "${calendar.timezone:UTC}")
    public void nightly() {
        recheckService.recheckAll(null);
    }

    @Override
    public void run(ApplicationArguments args) {
        if (Boolean.parseBoolean(environment.getProperty("calendar.recheck-on-startup", "false"))) {
            log.info("Re-checking saved campaigns at startup");
            recheckService.recheckAll(null);
        }
    }
}
