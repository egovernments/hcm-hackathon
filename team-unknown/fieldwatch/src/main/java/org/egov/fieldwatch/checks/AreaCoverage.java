package org.egov.fieldwatch.checks;

/**
 * One area on the campaign day: children planned for the whole round, and children visited since the round began. Counts only.
 * In a bednet campaign households is true, and both numbers are households.
 */
public record AreaCoverage(String areaPath, boolean households, int roundDay, int target, int visited) {}
