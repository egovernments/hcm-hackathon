package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.LocalDate;
import java.util.Set;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/flags")
@Tag(name = "2. Anomaly details")
class AnomalyDetailsController {
    private static final Set<String> STATUSES = Set.of("NEW", "IN_REVIEW", "VALIDATED", "ACTION", "CLOSED", "DISMISSED");
    private static final Set<String> SEVERITIES = Set.of("high", "medium", "low");

    private final FlagService service;
    private final FlagRepository flags;

    AnomalyDetailsController(FlagService service, FlagRepository flags) {
        this.service = service;
        this.flags = flags;
    }

    @GetMapping
    @Operation(summary = "List flags, most urgent first", description = "sort=suggested puts overdue flags first, then follows the AI "
            + "agent's suggestion. It is ignored while suggested_order is false in the answer.")
    Dto.FlagPage list(@RequestParam(defaultValue = "") Set<String> status, @RequestParam(defaultValue = "") Set<String> severity,
                      @RequestParam(name = "rule_id", required = false) String ruleId, @RequestParam(required = false) String area,
                      @RequestParam(required = false) Boolean escalated, @RequestParam(required = false) LocalDate from,
                      @RequestParam(required = false) LocalDate to, @RequestParam(defaultValue = "urgent") String sort,
                      @RequestParam(defaultValue = "50") int limit,
                      @RequestParam(defaultValue = "0") long cursor, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        if (!STATUSES.containsAll(status)) throw new ApiException(422, "INVALID", "Unknown status.", "status");
        if (!SEVERITIES.containsAll(severity)) throw new ApiException(422, "INVALID", "Unknown severity.", "severity");
        if (!Set.of("urgent", "suggested").contains(sort)) throw new ApiException(422, "INVALID", "Sort is urgent or suggested.", "sort");
        if (area != null && !area.endsWith("/")) throw new ApiException(422, "INVALID", "An area ends with a slash.", "area");
        if (limit < 1 || limit > 200) throw new ApiException(422, "INVALID", "Limit is 1 to 200.", "limit");
        if (cursor < 0) throw new ApiException(422, "INVALID", "Use the cursor from the last page.", "cursor");
        return flags.search(new FlagRepository.Filter(status, severity, ruleId, area, escalated, from, to), sort.equals("suggested"), limit, cursor, viewer);
    }

    @GetMapping("/summary")
    @Operation(summary = "Open flags in total and per area")
    Dto.Summary summary(@Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return flags.summary(viewer);
    }

    @GetMapping("/{id}")
    @Operation(summary = "Everything the flag card shows")
    Dto.Flag get(@PathVariable long id, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return service.get(id, viewer);
    }

    @GetMapping("/{id}/activity")
    @Operation(summary = "The worker's day in hourly counts")
    Dto.Activity activity(@PathVariable long id, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return service.activity(id, viewer);
    }
}
