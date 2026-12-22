package org.egov.fieldwatch.checks;

import java.time.Instant;

/** One successful delivery. workerRef is a pseudonym. occurredAt is phone time, arrivedAt is server time. */
public record Delivery(String workerRef, String areaPath, Instant occurredAt, Instant arrivedAt) {}
