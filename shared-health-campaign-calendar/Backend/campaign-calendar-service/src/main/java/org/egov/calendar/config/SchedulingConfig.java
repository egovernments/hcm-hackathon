package org.egov.calendar.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;

/** Turns on the timed jobs: the nightly re-check, the email sender, reminders and clean-up. */
@Configuration
@EnableScheduling
public class SchedulingConfig {
}
