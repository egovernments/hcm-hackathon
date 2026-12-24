package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.fieldwatch.checks.Condition;

/**
 * A rule for the next campaign, learned from this one. To decide about it, send its id, for another limit than the suggested one limit, and
 * to use it in some areas only inAreas.
 */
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
    @Schema(description = "Which condition of the rule changes, counted from 0")
    private Integer condition;
    @Schema(description = "What that condition compares, such as deliveries_in_window")
    private String metric;
    @Schema(description = "GT or GTE: a higher value is worse, so a wider limit is higher. LT or LTE: it is lower")
    private Condition.Op op;
    @Schema(description = "Null for a new rule")
    private Integer limitNow;
    private Integer limit;
    @Schema(description = "The limits to choose from, and what each would have done in this campaign")
    private List<Option> options;
    @Schema(description = "The decisions it was learned from, for the whole state and each area. Null for a new rule")
    private Evidence evidence;
    @Schema(description = "Where the limit is used: area paths from evidence.areas. Empty: every area. Sent with an ACCEPT to use it in some areas only")
    @Size(max = 500)
    private List<String> inAreas;
    private String reason;
    @Schema(description = "Who chose and explained it: AI, STANDARD, which is plain counting, or EARLIER: accepted after an earlier campaign "
            + "of this state and kind, offered here and not used until a manager accepts it")
    private String source;
    @Schema(description = "For source EARLIER: the campaign it was learned in")
    @Size(max = 64)
    private String learnedFrom;
    @Schema(description = "The kind of campaign it was learned in, such as MR-DN or AZT")
    @Size(max = 64)
    private String campaignType;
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
        @Schema(description = "True when it keeps every confirmed flag in the whole state. False: it may only be used in some areas")
        private Boolean allAreas;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @Schema(name = "DigitSuggestionEvidence", description = "Counts only. Supervisors are counted, never named")
    public static class Evidence {
        private int confirmed;
        private int dismissed;
        @Schema(description = "Dismissed without a reason that says something about the limit")
        private int unclear;
        private int supervisors;
        private List<Area> areas;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @JsonInclude(JsonInclude.Include.NON_NULL)
    @Schema(name = "DigitSuggestionArea")
    public static class Area {
        private String area;
        @Schema(description = "As the HCM app shows it. Null when HCM has no name")
        private String name;
        private int confirmed;
        private int dismissed;
        private int unclear;
        private int supervisors;
        @Schema(description = "Enough answers from enough supervisors for a limit of its own")
        private boolean enough;
        private List<AreaOption> options;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class AreaOption {
        private int limit;
        private int falseAlarmsAvoided;
        private int confirmedKept;
        @Schema(description = "This area may use this limit as its own")
        private boolean usable;
    }
}
