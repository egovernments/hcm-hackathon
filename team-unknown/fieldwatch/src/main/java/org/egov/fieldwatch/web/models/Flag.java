package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.models.AuditDetails;
import org.egov.fieldwatch.api.Dto;
import org.egov.fieldwatch.api.Move;

/**
 * One flag. A list has the first block only. An update reads id, tenantId, rowVersion and context; the rest is ignored.
 * Times are milliseconds, as in the other HCM services.
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
@JsonInclude(JsonInclude.Include.NON_NULL)
@Schema(name = "DigitFlag")
public class Flag {
    @NotNull
    private Long id;
    @NotNull
    private String tenantId;
    @NotNull
    private Integer rowVersion;
    private String campaignNumber;
    private String ruleId;
    private String title;
    private String severity;
    private String status;
    private Integer level;
    /** Null when the flag is about an area. */
    @JsonInclude
    private String workerRef;
    @Schema(description = Dto.WORKER_NAME_HELP)
    private String workerName;
    private String areaPath;
    @Schema(description = Dto.NAME_HELP)
    private String areaName;
    private Long eventAt;
    @JsonInclude
    private Long ackDueAt;
    @Schema(description = Dto.PRIORITY_HELP)
    private String priority;
    private List<String> because;
    /** The analysis on demand that raised it. */
    private Long analysisId;

    private LocalDate day;
    private Integer ruleVersion;
    private String explanation;
    private String innocentReason;
    private BigDecimal measured;
    private BigDecimal threshold;
    @Schema(type = "object")
    private JsonNode evidence;
    @Schema(type = "object", description = Dto.CONTEXT_HELP)
    private ObjectNode context;
    private Long detectedAt;
    @JsonInclude
    private Long closeDueAt;
    private List<Move> allowedActions;
    /** Null when there is none, and always null in a list. */
    @JsonInclude
    private Penalty penalty;
    private List<TrailEntry> trail;
    private AuditDetails auditDetails;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class TrailEntry {
        private Long at;
        private String actor;
        private String action;
        private String fromStatus;
        private String toStatus;
        private String reasonCode;
        private String comments;
        /** The case, when the step was one decision for several flags. */
        @JsonInclude(JsonInclude.Include.NON_NULL)
        private Long caseId;
    }
}
