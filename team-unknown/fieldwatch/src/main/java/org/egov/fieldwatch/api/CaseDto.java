package org.egov.fieldwatch.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;

/** The shapes of the case calls. Times are milliseconds. */
public final class CaseDto {
    /** Flags in one decision. */
    private static final int MOST_FLAGS = 200;

    /** The headings of the list, in this order. */
    public enum Lane { DO_NOW, QUICK_CHECK, CAN_WAIT }

    /** AREA: one rule, many workers. WORKER: several flags of one worker. SINGLE: a flag that is in no case, so it has no id. */
    public enum Kind { AREA, WORKER, SINGLE }

    public enum Skip { CHANGED, MOVE_NOT_ALLOWED, NOT_ESCALATED, NOT_IN_CASE }

    private CaseDto() {}

    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record Search(@Schema(description = "With ids, each case comes back with its flags and a sample") @Size(max = 50) Set<Long> id,
                         Set<Lane> lane, @Schema(description = "One area and everything below it. Ends with a slash") String areaPath) {}

    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record LaneCount(Lane lane, long cases, long flags) {}

    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record Item(long id, int rowVersion, String ruleId, String title, String workerRef, @Schema(description = Dto.WORKER_NAME_HELP) String workerName,
                       BigDecimal measured, BigDecimal threshold, String status, boolean canAct) {}

    /**
     * One line of the list. status is the earliest among the open flags, or FINISHED. innocentReason is the text of the rule with the
     * highest flag. sample and flags only come with a search by id.
     */
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @JsonInclude(JsonInclude.Include.NON_NULL)
    @Schema(name = "FlagCase")
    public record Case(Long id, Long flagId, String tenantId, Kind kind, Lane lane, List<String> ruleIds, String title, String severity, String status,
                       String areaPath, LocalDate day, String workerRef, @Schema(description = Dto.WORKER_NAME_HELP) String workerName,
                       long openFlags, long workers, boolean escalated, BigDecimal measuredMin, BigDecimal measuredMax, BigDecimal threshold, Long ackDueAt, Long closeDueAt,
                       boolean canAct, List<Move> allowedActions, Integer sampleFrom, String innocentReason, List<Long> sample, List<Item> flags) {}

    public record Page(List<Case> items, long total, List<LaneCount> lanes) {}

    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record Seen(@NotNull Long id, @NotNull Integer rowVersion) {}

    /** flags: those the user saw and decided about. Any other flag of the case stays as it is. */
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record Decision(@NotNull Long id, @NotNull String tenantId, @Size(max = MOST_FLAGS) List<@jakarta.validation.Valid @NotNull Seen> flags,
                           @Size(max = MOST_FLAGS) List<@NotNull Long> takeOut, Boolean sampleChecked, @Schema(type = "object") ObjectNode context) {}

    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record Skipped(long id, Skip reason) {}

    public record Result(List<Long> decided, List<Skipped> skipped, List<Long> takenOut, Case after) {}
}
