package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.service.auth.AuthService;
import org.egov.calendar.service.connector.ConnectorService;
import org.egov.calendar.web.models.ConnectorRequest;
import org.egov.calendar.web.models.ConnectorResult;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * "Connect a platform" on the Add campaign screen: a signed-in partner reads their programs from DHIS2, checks
 * them against the calendar (_find) and adds the ones they pick (_publish).
 */
@RestController
@RequestMapping("/v1/connectors")
@RequiredArgsConstructor
public class ConnectorController {

    private final ConnectorService connectorService;
    private final AuthService authService;

    /** The platforms, and whether the calendar connects to them yet. */
    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> platforms() {
        List<Map<String, Object>> list = ConnectorService.PLATFORMS.entrySet().stream()
                .sorted(Map.Entry.comparingByKey())
                .map(e -> Map.<String, Object>of("platform", e.getKey(), "supported", e.getValue()))
                .toList();
        return ResponseEntity.ok(Map.of("Platforms", list));
    }

    /** The programs on the platform as campaigns, each checked against the calendar. Saves nothing. */
    @PostMapping(value = "/{platform}/_find", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ConnectorResult> find(@PathVariable String platform, @RequestBody ConnectorRequest request,
                                                @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        return ResponseEntity.ok(connectorService.run(platform, request, true, authService.required(authorization)));
    }

    /** Adds the programs picked (from _find, with the partner's choices) to the calendar. */
    @PostMapping(value = "/{platform}/_publish", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ConnectorResult> publish(@PathVariable String platform, @RequestBody ConnectorRequest request,
                                                   @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        return ResponseEntity.ok(connectorService.run(platform, request, false, authService.required(authorization)));
    }
}
