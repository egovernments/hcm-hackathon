package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.service.ClashService;
import org.egov.calendar.service.SavedClashService;
import org.egov.calendar.web.models.ClashCheckRequest;
import org.egov.calendar.web.models.ClashCheckResponse;
import org.egov.calendar.web.models.ClashDecisionRequest;
import org.egov.calendar.web.models.ClashDecisionResponse;
import org.egov.calendar.web.models.ClashSearchRequest;
import org.egov.calendar.web.models.ClashSearchResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Clash APIs. Partners may sign in; RequestInfo and its authToken are optional and not checked.
 */
@RestController
@RequestMapping("/v1/clash")
@RequiredArgsConstructor
public class ClashController {

    private final ClashService clashService;
    private final SavedClashService savedClashService;
    private final org.egov.calendar.service.RecheckService recheckService;
    private final org.egov.calendar.config.AdminKeyGuard adminKeyGuard;
    private final org.egov.calendar.service.auth.AuthService authService;

    /**
     * Works every saved flag out again with today's rules (admin only, header X-Admin-Key). Nothing
     * runs it on a timer; call it after changing settings or uploading an area list to see the effect at once.
     */
    @PostMapping(value = "/_recheck", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<org.egov.calendar.web.models.RecheckResponse> recheck(
            @RequestBody(required = false) java.util.Map<String, Object> ignored,
            @org.springframework.web.bind.annotation.RequestHeader(name = org.egov.calendar.config.AdminKeyGuard.HEADER,
                    required = false) String adminKey) {
        adminKeyGuard.require(adminKey);
        var result = recheckService.recheckAll(null);
        if (result == null) {
            throw new org.egov.calendar.exception.CustomException(org.egov.calendar.exception.ErrorCodes.RECHECK_RUNNING,
                    "A re-check is already running. Try again in a minute.", org.springframework.http.HttpStatus.CONFLICT);
        }
        return ResponseEntity.ok(result);
    }

    /**
     * Preview check for HCM Console (workbench-ui) while a campaign is being created or edited. Saves nothing.
     * {@code explain} is still accepted so older callers keep working; it no longer adds anything.
     */
    @PostMapping(value = "/_check", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ClashCheckResponse> check(@RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                                                    @RequestBody(required = false) ClashCheckRequest request,
                                                    @RequestParam(name = "explain", defaultValue = "false") boolean explain) {
        if (request == null) {
            throw new CustomException(ErrorCodes.MISSING_CAMPAIGN_DETAILS, "CampaignDetails is required");
        }
        ClashCheckResponse response = clashService.check(request.getRequestInfo(), request.getCampaignDetails());
        signedInEmail(authorization).ifPresent(email -> clashService.markOwn(response, email));
        return ResponseEntity.ok(response);
    }

    /** The check is open to everyone, so a sign-in that has expired is the same as none. */
    private java.util.Optional<String> signedInEmail(String authorization) {
        try {
            return authService.userFrom(authorization).map(org.egov.calendar.repository.UserRepository.User::email);
        } catch (CustomException e) {
            return java.util.Optional.empty();
        }
    }

    /** Lists saved clashes. */
    @PostMapping(value = "/_search", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ClashSearchResponse> search(@RequestBody(required = false) ClashSearchRequest request) {
        if (request == null) {
            throw new CustomException(ErrorCodes.MISSING_SEARCH_CRITERIA, "SearchCriteria is required");
        }
        return ResponseEntity.ok(savedClashService.search(request.getRequestInfo(), request.getSearchCriteria()));
    }

    /** Records a campaign owner's decision on a saved clash. */
    @PostMapping(value = "/_decide", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<ClashDecisionResponse> decide(@RequestBody(required = false) ClashDecisionRequest request,
            @org.springframework.web.bind.annotation.RequestHeader(name = org.springframework.http.HttpHeaders.AUTHORIZATION,
                    required = false) String authorization) {
        var user = authService.userFrom(authorization).orElse(null);
        if (request == null) {
            throw new CustomException(ErrorCodes.MISSING_CLASH_DECISION, "Decision is required");
        }
        return ResponseEntity.ok(savedClashService.decide(request.getRequestInfo(), request.getDecision(), user));
    }
}
