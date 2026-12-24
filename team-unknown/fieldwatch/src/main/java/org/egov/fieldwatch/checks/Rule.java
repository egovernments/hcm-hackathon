package org.egov.fieldwatch.checks;

import com.fasterxml.jackson.annotation.JsonInclude;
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
 * @param areaLimits other limits for some areas, learned from a campaign or set by a person. Empty: the same limits everywhere
 */
@Builder(toBuilder = true)
public record Rule(String id, int version, String signal, String title, String severity, Map<String, Object> params, List<Condition> when,
                   List<List<Condition>> skipWhen, String explanation, String innocentReason, boolean enabled,
                   @JsonInclude(JsonInclude.Include.NON_EMPTY) List<AreaLimit> areaLimits) {
    public Rule {
        params = params == null ? Map.of() : params;
        when = when == null ? List.of() : when;
        skipWhen = skipWhen == null ? List.of() : skipWhen;
        areaLimits = areaLimits == null ? List.of() : areaLimits;
    }
}
