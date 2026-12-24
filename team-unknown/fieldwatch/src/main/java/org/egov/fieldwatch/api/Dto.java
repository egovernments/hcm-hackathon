package org.egov.fieldwatch.api;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/** Request and response shapes. JSON names are snake_case. */
public final class Dto {
    private Dto() {}

    public enum Reason { BULK_ENTRY, GPS_ERROR, APPROVED_HOURS, SHARED_DEVICE, AREA_CHANGED, THRESHOLD_TOO_STRICT, OTHER }

    public static final String CONTEXT_HELP = "Any of contact_made (NONE, CALL, VISIT), finding, action_type "
            + "(CALL, VISIT, RETRAIN, STOCK_RECOUNT, DATA_FIX, OTHER), action_due (date), outcome, linked_flag_ids. Null clears a field.";

    public record TransitionRequest(@NotNull Move action, @NotNull Integer rowVersion, @Size(max = 500) String note,
                                    Reason reasonCode, @Schema(type = "object", description = CONTEXT_HELP) ObjectNode context) {}

    public record ContextRequest(@NotNull Integer rowVersion,
                                 @NotNull @Schema(type = "object", description = CONTEXT_HELP) ObjectNode context) {}

    static final String TENANT_HELP = "The state the flag comes from. Null for flags raised before 23 December 2026";

    public static final String NAME_HELP = "The name of the area, as the HCM app shows it. Null when HCM has none";

    public static final String WORKER_NAME_HELP = "The name to show for the worker. Null when we have none: show workerRef then";

    public static final String PRIORITY_HELP = "FIRST, NORMAL or LATER, suggested by the AI agent for a flag nobody has started on. Null without a suggestion";

    public record FlagItem(long id, String title, String severity, String status, int level,
                           @Schema(description = TENANT_HELP) String tenant, String campaign, String workerRef,
                           @Schema(description = WORKER_NAME_HELP) String workerName, String areaPath,
                           @Schema(description = NAME_HELP) String areaName, Instant eventAt, Instant ackDueAt,
                           @JsonIgnore String ruleId, @JsonIgnore int rowVersion,
                           @Schema(description = PRIORITY_HELP) String priority, List<String> because, @JsonIgnore Long analysisId) {}

    /** suggestedOrder: whether sort=suggested can be asked for. */
    public record FlagPage(List<FlagItem> items, long total, String nextCursor, boolean suggestedOrder) {}

    public record RuleInfo(String id, int version, @Schema(type = "object") JsonNode params) {}

    public record TrailItem(Instant at, String actor, String action, String fromStatus, String toStatus,
                            String reasonCode, String note, @JsonInclude(JsonInclude.Include.NON_NULL) Long caseId) {}

    public record Flag(long id, String status, String severity, int level, int rowVersion, String title, String explanation,
                       String innocentReason, @Schema(description = TENANT_HELP) String tenant, String campaign,
                       String workerRef, @Schema(description = WORKER_NAME_HELP) String workerName, String areaPath,
                       @Schema(description = NAME_HELP) String areaName, LocalDate day, RuleInfo rule,
                       BigDecimal measured, BigDecimal threshold, @Schema(type = "object") JsonNode evidence,
                       @Schema(type = "object") JsonNode context, Instant eventAt, Instant detectedAt, Instant ackDueAt,
                       Instant closeDueAt, List<Move> allowedActions, List<TrailItem> trail,
                       @JsonIgnore Instant createdAt, @JsonIgnore Instant changedAt, @JsonIgnore Penalty penalty,
                       @JsonIgnore Long analysisId) {
        Flag with(List<TrailItem> items, Penalty given) {
            return new Flag(id, status, severity, level, rowVersion, title, explanation, innocentReason, tenant, campaign, workerRef, workerName,
                    areaPath, areaName, day, rule, measured, threshold, evidence, context, eventAt, detectedAt, ackDueAt, closeDueAt, allowedActions, items,
                    createdAt, changedAt, given, analysisId);
        }
    }

    /** For the field supervisor who let the flag pass its time limit. */
    public record Penalty(long flagId, String supervisor, String givenBy, Instant givenAt, String comments) {}

    public record HourCount(int hour, long deliveries) {}

    public static final String USUAL_HELP = "What the other workers nearby usually had in each hour of that day. Hours with 0 are left out. "
            + "Empty for a flag about an area, or when fewer than five others worked nearby";

    /** Another flag of the same worker. reasonCode tells why it was dismissed. */
    public record WorkerFlag(long id, String title, String status, String reasonCode, Instant eventAt) {}

    /** workerFlags has the newest 50, and otherFlags their ids. */
    public record Activity(String workerRef, String areaPath, LocalDate date, List<HourCount> hours,
                           @Schema(description = USUAL_HELP) List<HourCount> usualHours, Instant lastSyncAt,
                           List<Long> otherFlags, List<WorkerFlag> workerFlags) {}

    public record AreaCount(String areaPath, @Schema(description = NAME_HELP) String areaName, long open, long high) {}

    public record Summary(long open, long high, long escalated, List<AreaCount> areas) {}

    public record ErrorBody(String code, String message, List<String> fields) {}
}
