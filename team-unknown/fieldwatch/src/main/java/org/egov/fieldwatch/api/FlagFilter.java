package org.egov.fieldwatch.api;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Set;

/** Which flags to list. An empty set or a null means: any. changedSince is server time, not campaign time. */
public record FlagFilter(Set<Long> ids, Set<String> ruleIds, Set<String> status, Set<String> severity, String area, Boolean escalated,
                         LocalDate from, LocalDate to, Instant changedSince) {}
