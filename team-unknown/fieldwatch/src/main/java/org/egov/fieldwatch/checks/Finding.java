package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;

/** What a check returns. workerRef is null when the finding is about an area. Evidence holds counts and times only. */
public record Finding(Rule rule, String campaign, String workerRef, String areaPath, LocalDate day,
                      BigDecimal measured, BigDecimal threshold, Instant eventAt, Map<String, Object> evidence) {
    public String fingerprint() {
        return String.join("|", rule.id(), campaign, workerRef != null ? workerRef : areaPath, day.toString());
    }
}
