package org.egov.fieldwatch.ai;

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
 */
@ConfigurationProperties("fieldwatch.learning")
public record LearningProperties(int days, int minWorkerDays,
                                 int maxFlaggedPct, int minDismissed, int duplicatePct, boolean runAtStart) {}
