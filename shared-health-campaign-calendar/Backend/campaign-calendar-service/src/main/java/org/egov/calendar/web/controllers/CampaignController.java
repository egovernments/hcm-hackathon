package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.service.CampaignService;
import org.egov.calendar.web.models.CampaignCalendarRequest;
import org.egov.calendar.web.models.CampaignCalendarResponse;
import org.egov.calendar.web.models.CampaignSearchRequest;
import org.egov.calendar.web.models.CampaignSearchResponse;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Puts campaigns into the calendar, keeps them in step with HCM, and lists them. Partners may sign in. */
@RestController
@RequestMapping("/v1/campaign")
@RequiredArgsConstructor
public class CampaignController {

    private final CampaignService campaignService;
    private final org.egov.calendar.service.auth.AuthService authService;

    private static final String AUTH = org.springframework.http.HttpHeaders.AUTHORIZATION;

    /** Call after HCM has created the campaign. 409 when it is already in the calendar. */
    @PostMapping(value = "/addToCalendar", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<CampaignCalendarResponse> addToCalendar(@RequestBody(required = false) CampaignCalendarRequest request,
            @org.springframework.web.bind.annotation.RequestHeader(name = AUTH, required = false) String authorization) {
        var user = authService.userFrom(authorization).orElse(null);
        requireBody(request);
        return ResponseEntity.ok(campaignService.addToCalendar(request.getRequestInfo(), request.getCampaignDetails(), user));
    }

    /**
     * Delete a campaign from the calendar. Only the signed-in partner who added it can: send
     * "Authorization: Bearer &lt;calendar token&gt;". Its flags with other campaigns go with it.
     */
    @PostMapping(value = "/_delete", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<org.egov.calendar.web.models.CampaignDeleteResponse> delete(
            @RequestBody(required = false) org.egov.calendar.web.models.CampaignDeleteRequest request,
            @org.springframework.web.bind.annotation.RequestHeader(name = AUTH, required = false) String authorization) {
        var user = authService.userFrom(authorization).orElse(null);
        var target = request == null ? null : request.getCampaign();
        return ResponseEntity.ok(campaignService.delete(request == null ? null : request.getRequestInfo(),
                target == null ? null : target.getId(), target == null ? null : target.getSourceSystem(), user,
                request == null ? null : request.getReason()));
    }

    /** Call after HCM has updated the campaign (dates, areas, cycles, status). Adds it when it is missing. */
    @PostMapping(value = "/syncToCalendar", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<CampaignCalendarResponse> syncToCalendar(@RequestBody(required = false) CampaignCalendarRequest request,
            @org.springframework.web.bind.annotation.RequestHeader(name = AUTH, required = false) String authorization) {
        var user = authService.userFrom(authorization).orElse(null);
        requireBody(request);
        return ResponseEntity.ok(campaignService.syncToCalendar(request.getRequestInfo(), request.getCampaignDetails(), user,
                request.getReason()));
    }

    /**
     * One campaign with its areas and open flags. {id} is this service's id, or the HCM campaign id
     * (with ?sourceSystem= when it is not HCM).
     */
    @org.springframework.web.bind.annotation.GetMapping(value = "/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<org.egov.calendar.web.models.CampaignDetailResponse> detail(
            @org.springframework.web.bind.annotation.PathVariable("id") String id,
            @org.springframework.web.bind.annotation.RequestParam(name = "sourceSystem", required = false) String sourceSystem) {
        return ResponseEntity.ok(campaignService.detail(id, sourceSystem));
    }

    @PostMapping(value = "/_search", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<CampaignSearchResponse> search(@RequestBody(required = false) CampaignSearchRequest request,
            @org.springframework.web.bind.annotation.RequestHeader(name = AUTH, required = false) String authorization) {
        var user = authService.userFrom(authorization).orElse(null);
        if (request == null) {
            throw new CustomException(ErrorCodes.MISSING_SEARCH_CRITERIA, "SearchCriteria is required");
        }
        return ResponseEntity.ok(campaignService.search(request.getRequestInfo(), request.getSearchCriteria(), user));
    }

    private static void requireBody(CampaignCalendarRequest request) {
        if (request == null) {
            throw new CustomException(ErrorCodes.MISSING_CAMPAIGN_DETAILS, "CampaignDetails is required");
        }
    }
}
