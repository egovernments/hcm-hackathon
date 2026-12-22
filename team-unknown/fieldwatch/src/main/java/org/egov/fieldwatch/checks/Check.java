package org.egov.fieldwatch.checks;

import java.time.ZoneId;
import java.util.List;

/** One anomaly check. Pure logic: no database, no clock, no logging of rows. */
public interface Check {
    /** Matches "check" in rules.yaml. */
    String name();

    List<Finding> run(List<Delivery> deliveries, Rule rule, String campaign, ZoneId zone);
}
