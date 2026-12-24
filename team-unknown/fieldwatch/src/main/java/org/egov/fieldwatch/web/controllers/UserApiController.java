package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.security.SecurityRequirements;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.api.ApiException;
import org.egov.fieldwatch.auth.AuthProperties;
import org.egov.fieldwatch.auth.SignIn;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.AreaNames;
import org.egov.fieldwatch.engine.CampaignDates;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.web.access.HcmUsers;
import org.egov.fieldwatch.web.access.RequestAccess;
import org.egov.fieldwatch.web.models.EmptyResponse;
import org.egov.fieldwatch.web.models.LogoutRequest;
import org.egov.fieldwatch.web.models.RequestInfoWrapper;
import org.egov.fieldwatch.web.models.SupervisorResponse;
import org.egov.fieldwatch.web.models.SupervisorResponse.Assignment;
import org.egov.fieldwatch.web.models.SupervisorResponse.Campaign;
import org.egov.fieldwatch.web.models.SupervisorResponse.Supervisor;
import org.egov.fieldwatch.web.models.TokenResponse;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Sign-in and sign-out in the shape of HCM's user service, so the dashboard can use the real one later by changing the address. */
@RestController
@RequiredArgsConstructor
@Tag(name = "DIGIT 0. Sign-in")
class UserApiController {
    private final SignIn signIn;
    private final AuthProperties auth;
    private final FieldWatchProperties properties;
    private final AreaNames names;
    private final CampaignDay day;
    private final CampaignDates dates;

    @PostMapping(value = RequestAccess.SIGN_IN, consumes = MediaType.APPLICATION_FORM_URLENCODED_VALUE)
    @SecurityRequirements
    @Operation(summary = "Sign in. Send the access_token as RequestInfo.authToken on every other call")
    ResponseEntity<?> token(@RequestParam String username, @RequestParam String password) {
        try {
            SignIn.Opened opened = signIn.open(username, password);
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(TokenResponse.builder().accessToken(opened.token()).tokenType("bearer")
                    .expiresIn(auth.sessionTtl().toSeconds()).scope("read").userRequest(HcmUsers.of(opened.viewer(), properties.tenant(), auth)).build());
        } catch (SignIn.Refused e) {
            if (e.lockedOut) throw new ApiException(429, "TOO_MANY_ATTEMPTS", e.getMessage());
            return ResponseEntity.badRequest().cacheControl(CacheControl.noStore())
                    .body(Map.of("error", "invalid_request", "error_description", "Invalid login credentials"));
        }
    }

    @PostMapping("/user/_logout")
    @Operation(summary = "Sign out. The token stops working at once")
    ResponseEntity<EmptyResponse> logout(@RequestBody LogoutRequest request) {
        signIn.close(request.getRequestInfo().getAuthToken());
        return ResponseEntity.ok(new EmptyResponse(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true)));
    }

    @PostMapping("/supervisor/v1/_search")
    @Operation(summary = "Who is signed in, and which areas they see")
    ResponseEntity<SupervisorResponse> supervisor(@RequestBody RequestInfoWrapper request,
                                                  @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        var areas = viewer.assignments().stream()
                .map(a -> Assignment.builder().areaPath(a.path()).areaName(names.of(a.path())).level(a.level()).role(auth.roleOf(a.level())).build()).toList();
        CampaignDates.Dates known = dates.find().orElse(new CampaignDates.Dates(null, null));
        return ResponseEntity.ok(SupervisorResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .supervisor(Supervisor.builder().userName(viewer.userId()).tenantId(properties.tenant())
                        .roles(areas.stream().map(Assignment::getRole).distinct().toList()).assignments(areas)
                        .campaign(Campaign.builder().id(properties.campaign()).name(names.ofCampaign()).day(day.day()).tz(properties.timezone().getId())
                                .startDate(known.start()).endDate(known.end()).build())
                        .build()).build());
    }
}
