package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.service.TelemetryService;
import org.egov.calendar.web.models.TelemetrySummary;
import org.egov.calendar.web.models.TelemetrySummaryRequest;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Usage numbers for one country. No login is needed for now. */
@RestController
@RequestMapping("/v1/telemetry")
@RequiredArgsConstructor
public class TelemetryController {

    private final TelemetryService telemetryService;

    @PostMapping(value = "/_summary", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<TelemetrySummary> summary(@RequestBody(required = false) TelemetrySummaryRequest request) {
        if (request == null) {
            throw new CustomException(ErrorCodes.INVALID_COUNTRY, "country is required");
        }
        return ResponseEntity.ok(telemetryService.summary(request.getRequestInfo(), request));
    }
}
