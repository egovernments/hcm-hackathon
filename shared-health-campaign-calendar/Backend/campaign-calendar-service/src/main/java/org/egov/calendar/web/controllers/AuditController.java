package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.service.audit.AuditLog;
import org.egov.calendar.web.models.AuditSearchRequest;
import org.egov.calendar.web.models.AuditSearchResponse;
import org.egov.calendar.web.models.CampaignHistoryResponse;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Reads the audit log: what changed in a calendar record, when, and through which kind of caller. No login is
 * needed, like the other read APIs: the log holds no personal data.
 */
@RestController
@RequestMapping("/v1")
@RequiredArgsConstructor
public class AuditController {

    private final AuditLog auditLog;

    /** Changes to any record, newest first. */
    @PostMapping(value = "/audit/_search", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<AuditSearchResponse> search(@RequestBody(required = false) AuditSearchRequest request) {
        if (request == null) {
            throw new CustomException(ErrorCodes.MISSING_SEARCH_CRITERIA, "SearchCriteria is required");
        }
        return ResponseEntity.ok(auditLog.search(request.getRequestInfo(), request.getSearchCriteria()));
    }

    /**
     * One campaign's changes and the steps of its saved flags, newest first. {id} is this service's id, or the HCM
     * campaign id (with ?sourceSystem= when it is not HCM).
     */
    @GetMapping(value = "/campaign/{id}/history", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<CampaignHistoryResponse> campaignHistory(@PathVariable("id") String id,
            @RequestParam(name = "sourceSystem", required = false) String sourceSystem,
            @RequestParam(name = "limit", required = false) Integer limit) {
        return ResponseEntity.ok(auditLog.campaignHistory(id, sourceSystem, limit));
    }
}
