package org.egov.fieldwatch.config;

import java.math.BigDecimal;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * When flags belong together, and how long a supervisor has for them.
 *
 * @param enabled     false: no new cases. Those that exist stay
 * @param aloneTimes  a flag this many times above its limit is never grouped, and keeps its own deadline
 * @param areaWorkers the same rule, area and day from at least this many workers is one case
 * @param workerFlags at least this many flags of one worker in one area are one case
 * @param review      least time to start the review of a case, in campaign time. Zero: only the deadline of each flag counts
 * @param close       time to finish a case, in campaign time
 * @param dueSoon     a deadline this near puts a case under "Do now"
 * @param sampleFrom  from this many flags, a dismissal needs a look at the sample first
 */
@ConfigurationProperties("fieldwatch.cases")
public record CaseProperties(boolean enabled, BigDecimal aloneTimes, int areaWorkers, int workerFlags, Duration review, Duration close,
                             Duration dueSoon, int sampleFrom) {}
