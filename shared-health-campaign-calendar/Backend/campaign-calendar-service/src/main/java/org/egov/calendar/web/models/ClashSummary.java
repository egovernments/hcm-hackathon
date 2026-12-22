package org.egov.calendar.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;
import java.util.Map;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonIgnoreProperties(ignoreUnknown = true)
@JsonInclude(JsonInclude.Include.NON_NULL)
public class ClashSummary {
    private int total;
    /** Older type, no longer raised; always 0. */
    private int clash;
    private int combine;
    private int combineWithinWindow;
    private int sameIntervention;
    /** Flags from the strong cut-off (80 by default). */
    private int strong;
    /** Flags between the flag cut-off and the strong one. */
    private int good;
}
