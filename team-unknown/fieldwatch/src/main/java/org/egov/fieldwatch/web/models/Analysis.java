package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import java.time.LocalDate;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.models.AuditDetails;
import org.egov.fieldwatch.store.AnalysisStore.RuleStatus;
import org.egov.fieldwatch.store.AnalysisStore.Scope;
import org.egov.fieldwatch.store.AnalysisStore.Status;

/** One analysis. To start one, send the first block; the engine sets the rest. Times are milliseconds. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
@Schema(name = "DigitAnalysis")
public class Analysis {
    @NotBlank
    private String tenantId;
    @NotBlank
    private String campaignNumber;
    @Schema(description = "NEW, the default: only what HCM received since the last completed analysis. ALL: everything again")
    private Scope scope;
    @Schema(description = "The first campaign day to look at. Only for the first analysis and for ALL, else ignored. Default: the current campaign day")
    private LocalDate fromDay;
    @Schema(description = "Only for a demo or a test: act as if it were this time. In an answer: records up to this time were read, by the clock of HCM's server")
    private Long dataUntil;

    private Long id;
    private Status status;
    private Long dataFrom;
    private Long startedAt;
    private Long finishedAt;
    private Progress progress;
    @Schema(description = "Null for everyone but the campaign manager, and until the new records are counted")
    private Found found;
    @Schema(description = "Null for everyone but the campaign manager")
    private List<RuleResult> byRule;
    private Problem problem;
    private AuditDetails auditDetails;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @Schema(name = "AnalysisProgress")
    public static class Progress {
        private int rulesDone;
        private int rulesTotal;
        private int daysDone;
        private int daysTotal;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @Schema(name = "AnalysisFound")
    public static class Found {
        private long newRecords;
        private int workers;
        private int flagsRaised;
        private int flagsUpdated;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @Schema(name = "AnalysisRuleResult")
    public static class RuleResult {
        private String ruleId;
        private String title;
        private RuleStatus status;
        private int flagsRaised;
        private int flagsUpdated;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @Schema(name = "AnalysisProblem")
    public static class Problem {
        private String code;
        private String message;
    }
}
