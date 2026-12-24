package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.Set;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** Which flags to find. Every field is optional, and all given fields must match. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
public class FlagSearch {
    /** With ids, each flag comes back in full. */
    @Size(max = 50)
    private Set<Long> id;
    private Set<String> ruleId;
    private Set<String> status;
    private Set<String> severity;
    /** One area and everything below it. Ends with a slash. */
    private String areaPath;
    private Boolean escalated;
    private LocalDate fromDay;
    private LocalDate toDay;
    /** Flags that these analyses raised, not the ones they only updated. */
    @Size(max = 50)
    private Set<Long> analysisId;
    @Schema(description = "SUGGESTED: in the order the AI agent suggests. Only when suggestedOrder is true in the answer; otherwise the most urgent come first")
    private Sort sortBy;

    public enum Sort { URGENT, SUGGESTED }
}
