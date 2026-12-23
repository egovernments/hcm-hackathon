package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.LocalDate;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequiredArgsConstructor
@Tag(name = "3. Metrics")
class MetricsController {
    private final MetricsService service;

    @GetMapping("/api/metrics")
    @Operation(summary = "Counts, dismissal rate and median times: in total, per rule and per area",
            description = "Covers the signed-in user's areas. from and to are campaign days, both included. "
                    + "dismissal_rate is dismissed / (confirmed + dismissed), from 0 to 1, or null when no flag is decided. "
                    + "Medians are in minutes, and null when fewer than fieldwatch.metrics.min-for-median (5) flags have that time or while the replay clock stands still.")
    MetricsService.Metrics metrics(@RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to,
                    @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return service.metrics(from, to, viewer);
    }
}
