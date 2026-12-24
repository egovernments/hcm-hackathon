package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.api.ApiException;
import org.egov.fieldwatch.auth.AuthProperties;
import org.egov.fieldwatch.auth.SignIn;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.campaigns.MoreCampaigns;
import org.egov.fieldwatch.campaigns.RunningCampaign;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.web.models.Campaign;
import org.egov.fieldwatch.web.models.CampaignBulkResponse;
import org.egov.fieldwatch.web.models.CampaignRequest;
import org.egov.fieldwatch.web.models.RequestInfoWrapper;
import org.egov.fieldwatch.web.models.TokenResponse;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** A sign-in belongs to one campaign. Here a campaign manager sees the others they manage, and goes to one of them. */
@RestController
@RequestMapping("/campaign")
@RequiredArgsConstructor
@Tag(name = "DIGIT 0. Campaigns")
class CampaignApiController {
    private final MoreCampaigns campaigns;
    private final SignIn signIn;
    private final AuthProperties auth;
    private final FieldWatchProperties properties;

    @PostMapping("/v1/_search")
    @Operation(summary = "The campaigns of this state that the signed-in campaign manager looks after", description = "Only those FieldWatch runs, the one of "
            + "the sign-in among them.")
    ResponseEntity<CampaignBulkResponse> search(@RequestBody RequestInfoWrapper request,
                                                @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        List<Campaign> found = managedBy(viewer).stream().map(CampaignMapper::campaign).toList();
        return ResponseEntity.ok(CampaignBulkResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .totalCount((long) found.size()).campaigns(found).build());
    }

    @PostMapping("/v1/_open")
    @Operation(summary = "Go to another campaign without the password", description = "Answers like the sign-in, with a token for that campaign. It runs out when "
            + "the present sign-in does. The present token keeps working until you sign out with it.")
    ResponseEntity<TokenResponse> open(@Valid @RequestBody CampaignRequest request,
                                       @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        String asked = request.getCampaign().getCampaignNumber();
        Instant until = signIn.endOf(request.getRequestInfo().getAuthToken());
        SignIn.Opened opened = managedBy(viewer).stream().filter(c -> c.number().equals(asked)).findFirst().map(c -> c.open(viewer.userId(), until))
                .orElseThrow(() -> new ApiException(400, "NON_EXISTENT_ENTITY", "FieldWatch does not run this campaign, or it is not one of yours.",
                        "Campaign.campaignNumber"));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(CampaignMapper.token(opened, Duration.between(Instant.now(), until), properties.tenant(), auth));
    }

    private List<RunningCampaign> managedBy(Viewer viewer) {
        return campaigns.managedBy(viewer.userId(), properties.tenant());
    }
}
