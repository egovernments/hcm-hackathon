package org.egov.fieldwatch.checks;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.math.BigDecimal;

/**
 * Another limit for one condition of a rule, in one area only. The rest of the state keeps the rule's own limit.
 *
 * @param area           area path, such as "d1/b2/". It covers every area below it
 * @param condition      which condition of when, counted from 0
 * @param limit          the limit there
 * @param spotCheckEvery a case that only the rule's own limit would flag is still flagged once in this many, so the area is not left
 *                       unchecked. 0: never
 * @param learnedFrom    the campaign whose flags showed it, or null when a person set it
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record AreaLimit(String area, int condition, BigDecimal limit, int spotCheckEvery, String learnedFrom) {
    /** "d1/b2/v3/" is in "d1/b2/". */
    public boolean covers(String areaPath) {
        return area != null && areaPath != null && areaPath.startsWith(area);
    }
}
