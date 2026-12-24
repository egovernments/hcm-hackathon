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
    private final FlagService service;

    AnomalyDetailsController(FlagService service) {
        this.service = service;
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
        if (!Set.of("urgent", "suggested").contains(sort)) throw new ApiException(422, "INVALID", "Sort is urgent or suggested.", "sort");
        FlagFilter filter = new FlagFilter(Set.of(), ruleId == null ? Set.of() : Set.of(ruleId), status, severity, area, escalated, from, to, null, Set.of());
        return service.search(filter, sort.equals("suggested"), limit, cursor, viewer);
    }

    @GetMapping("/summary")
    @Operation(summary = "Open flags in total and per area")
    Dto.Summary summary(@Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return service.summary(viewer);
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
