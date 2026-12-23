package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** A rule for the next campaign, learned from this one. To decide about it, send its id and, for another limit than the suggested, limit. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
@Schema(name = "DigitSuggestion")
public class Suggestion {
    @NotNull
    private Long id;
    private String ruleId;
    @Schema(description = "NEW_RULE or CHANGE_LIMIT")
    private String kind;
    private String title;
    private String severity;
    private String innocentReason;
    @Schema(description = "Null for a new rule")
    private Integer limitNow;
    private Integer limit;
    @Schema(description = "The limits to choose from, and what each would have done in this campaign")
    private List<Option> options;
    private String reason;
    @Schema(description = "Who chose and explained it: AI or STANDARD, which is plain counting")
    private String source;
    @Schema(description = "PENDING, ACCEPTED or REJECTED")
    private String status;
    private String comments;
    private String decidedBy;
    private Long decidedAt;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public static class Option {
        private int limit;
        private Integer wouldFlag;
        private Integer falseAlarmsAvoided;
        private Integer confirmedKept;
    }
}
