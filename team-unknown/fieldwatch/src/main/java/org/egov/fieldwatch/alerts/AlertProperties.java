package org.egov.fieldwatch.alerts;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Alert emails. Set in application.properties under fieldwatch.alerts.
 *
 * @param dashboardUrl   links in the emails start with this
 * @param retry          waits before each new try when the mail service did not take an email. Given up after the last.
 * @param emailsPerRun   most emails handed over in one run
 * @param linesPerDigest most flags listed in one grouped email; the rest are counted
 */
@ConfigurationProperties("fieldwatch.alerts")
public record AlertProperties(String dashboardUrl, List<Duration> retry, int emailsPerRun, int linesPerDigest) {}
