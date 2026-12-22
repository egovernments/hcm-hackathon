package org.egov.fieldwatch.checks;

/** One area on the campaign day: children planned for the whole round, and children visited since the round began. Counts only. */
public record AreaCoverage(String areaPath, int roundDay, int target, int visited) {}
