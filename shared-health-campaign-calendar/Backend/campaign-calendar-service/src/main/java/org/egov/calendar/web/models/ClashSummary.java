package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** Counts of the flags in a check. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class ClashSummary {
    private int total;
    /** Flags from the strong cut-off (80 by default). */
    private int strong;
    /** Flags between the flag cut-off and the strong one. */
    private int good;
    /** Flags with the same campaign type on both sides. */
    private int sameType;
    /** Flags between campaigns of different types (place and dates alone reached the cut-off). */
    private int differentType;
}
