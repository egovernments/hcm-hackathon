package org.egov.fieldwatch.checks;

import java.time.Instant;
import java.util.Set;

/**
 * One record about one beneficiary, for the duplicate check. All refs are hashes made inside HCM's database.
 * beneficiaryRef is the same for two registrations that look like one child; registrationRef is not. They stay in memory and never go into a flag.
 * round and dose are null when the record does not have them.
 * givenAgain is true when the worker recorded a redose, for example after the child vomited.
 */
public record Visit(String workerRef, String beneficiaryRef, String registrationRef, String areaPath, Result result, Set<Medicine> medicines,
                    Integer round, Integer dose, boolean givenAgain, Instant occurredAt, Instant arrivedAt) {
    public enum Result { GIVEN, REFUSED, ABSENT, REFERRED, NOT_ELIGIBLE }

    /** Two strengths of one medicine, such as SPAQ-1 and SPAQ-2, have the same family. */
    public record Medicine(String variant, String family) {}
}
