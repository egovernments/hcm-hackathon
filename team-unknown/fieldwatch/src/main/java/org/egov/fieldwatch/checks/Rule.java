package org.egov.fieldwatch.checks;

import java.util.List;
import java.util.Map;
import lombok.Builder;

/**
 * One anomaly rule. It is data only: RuleRunner runs every rule the same way.
 *
 * @param signal   what is measured, the code of a Signal
 * @param params   settings of the signal. A missing one gets the signal's default
 * @param when     all of these must hold. The first one gives the flag its measured value and its limit
 * @param skipWhen no flag when all conditions of any of these groups hold
 */
@Builder(toBuilder = true)
public record Rule(String id, int version, String signal, String title, String severity, Map<String, Object> params, List<Condition> when,
                   List<List<Condition>> skipWhen, String explanation, String innocentReason, boolean enabled) {
    public Rule {
        params = params == null ? Map.of() : params;
        when = when == null ? List.of() : when;
        skipWhen = skipWhen == null ? List.of() : skipWhen;
    }
}
