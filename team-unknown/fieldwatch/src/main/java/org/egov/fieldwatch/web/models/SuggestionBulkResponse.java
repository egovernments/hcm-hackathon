package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.response.ResponseInfo;
import org.egov.fieldwatch.ai.RuleLearning;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SuggestionBulkResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    @JsonProperty("TotalCount")
    private Long totalCount;

    @JsonProperty("campaignNumber")
    private String campaignNumber;

    /** This campaign's kind, such as MR-DN. Only what campaigns of the same kind learned is offered. Empty when unknown. */
    @JsonProperty("campaignType")
    private String campaignType;

    /** False while the campaign data is still loading. */
    @JsonProperty("ready")
    private boolean ready;

    /** False when no AI agent is connected. Then the engine picks by counting. */
    @JsonProperty("aiOn")
    private boolean aiOn;

    @JsonProperty("lastRun")
    private Run lastRun;

    /** What an area needs for a limit of its own: answers from supervisors, how far from the state's limit, and how often it is still checked. */
    @JsonProperty("areaRules")
    private RuleLearning.AreaRules areaRules;

    /** This campaign's own. */
    @JsonProperty("Suggestions")
    private List<Suggestion> suggestions;

    /** What earlier campaigns of the same state decided. */
    @JsonProperty("Memory")
    private List<Learned> memory;

    /** brief is the exact text the AI was given. problem says why there was no AI answer, or what could not be read. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Run {
        private String status;
        private Long startedAt;
        private Long finishedAt;
        private int days;
        private int workerDays;
        private int suggested;
        private List<Duplicate> duplicates;
        private String source;
        private String brief;
        private String problem;
    }

    /** A pattern that was left out, and the rule that already finds the same. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Duplicate {
        private String rule;
        private String coveredBy;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Learned {
        private String campaignNumber;
        private String ruleId;
        private String title;
        private int limit;
        private boolean accepted;
        private Long decidedAt;
    }
}
