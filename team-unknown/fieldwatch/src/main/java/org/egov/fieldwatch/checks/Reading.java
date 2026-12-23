package org.egov.fieldwatch.checks;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import lombok.Builder;

/** What a signal measured for one worker, or for one area when workerRef is null. Evidence holds counts and times only. */
@Builder
public record Reading(String workerRef, String areaPath, LocalDate day, Instant at, Map<String, Measure> metrics, Map<String, Object> evidence) {
    public Reading {
        evidence = evidence == null ? Map.of() : evidence;
    }

    Subject subject() {
        return workerRef == null ? Subject.AREA : Subject.WORKER;
    }

    /** One flag for each of these. */
    String key() {
        return subject() + "|" + (workerRef == null ? areaPath : workerRef) + "|" + day;
    }
}
