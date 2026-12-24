package org.egov.fieldwatch.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Whether the rules run by themselves or when a campaign manager asks for it.
 *
 * @param onDemand nothing is read or checked until somebody starts an analysis
 * @param overlap  HCM stamps a record some time before it is in the database, so each analysis reads this much before its bookmark again
 * @param daysBack how many days before the current campaign day an analysis may begin
 */
@ConfigurationProperties("fieldwatch.analysis")
public record AnalysisProperties(boolean onDemand, Duration overlap, int daysBack) {}
