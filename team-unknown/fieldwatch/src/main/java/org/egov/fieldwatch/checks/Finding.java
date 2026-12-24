package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;

/**
 * What a check returns. workerRef is null when the finding is about an area. Evidence holds counts and times only.
 *
 * @param values what each condition of the rule compared, by metric. measured is the first one as the flag shows it
 */
public record Finding(Rule rule, String campaign, String workerRef, String areaPath, LocalDate day,
                      BigDecimal measured, BigDecimal threshold, Instant eventAt, Map<String, Object> evidence, Map<String, BigDecimal> values) {
    public Finding {
        values = values == null ? Map.of() : values;
    }

    public Finding(Rule rule, String campaign, String workerRef, String areaPath, LocalDate day, BigDecimal measured, BigDecimal threshold,
                   Instant eventAt, Map<String, Object> evidence) {
        this(rule, campaign, workerRef, areaPath, day, measured, threshold, eventAt, evidence, Map.of());
    }

    public String fingerprint() {
        return String.join("|", rule.id(), campaign, workerRef != null ? workerRef : areaPath, day.toString());
    }
}
