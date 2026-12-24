package org.egov.fieldwatch.ai;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The end-of-campaign analysis.
 *
 * @param days           campaign days to learn from, up to and with the loaded one
 * @param minWorkerDays  fewer worker days than this say too little, so nothing new is suggested
 * @param maxFlaggedPct  a rule that would flag a larger share of worker days is not suggested
 * @param minDismissed   dismissed flags needed before a higher limit is suggested
 * @param duplicatePct   a new rule is a duplicate when this share of what it finds was already flagged by one other rule
 * @param runAtStart     start the analysis once by itself when the campaign day has loaded, if this campaign has none yet
 * @param areaLevel      how many levels of an area path make one area for its own limit, such as 2 for "district/block/". 0: the whole path
 * @param areaMinAnswers confirmed and dismissed flags an area needs before it may have its own limit
 * @param areaMinSupervisors supervisors who must have decided them
 * @param areaMaxFactor  an area's own limit stays within this factor of the state's limit
 * @param areaSpotCheckEvery in an area with its own limit, a case that the state's limit would flag is still flagged once in this many. 0: never
 * @param areaExemptRules rules that are the same in every area, such as a child given the medicine twice
 * @param unclearReasons dismissal reasons that say nothing about the limit. A dismissal without a reason counts as unclear too
 */
@ConfigurationProperties("fieldwatch.learning")
public record LearningProperties(int days, int minWorkerDays,
                                 int maxFlaggedPct, int minDismissed, int duplicatePct, boolean runAtStart, int areaLevel, int areaMinAnswers,
                                 int areaMinSupervisors, double areaMaxFactor, int areaSpotCheckEvery, List<String> areaExemptRules,
                                 List<String> unclearReasons) {
    public LearningProperties {
        areaExemptRules = areaExemptRules == null ? List.of() : List.copyOf(areaExemptRules);
        unclearReasons = unclearReasons == null ? List.of() : List.copyOf(unclearReasons);
    }
}
