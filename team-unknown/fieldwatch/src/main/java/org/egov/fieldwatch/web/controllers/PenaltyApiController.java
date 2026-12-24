package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.api.ApiException;
import org.egov.fieldwatch.api.PenaltyService;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.web.models.Penalty;
import org.egov.fieldwatch.web.models.PenaltyRequest;
import org.egov.fieldwatch.web.models.PenaltyResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** Only unpacks and packs: PenaltyService holds the rules. */
@RestController
@RequiredArgsConstructor
@Tag(name = "DIGIT 1. Flags")
class PenaltyApiController {
    private final PenaltyService service;
    private final FieldWatchProperties properties;

    @PostMapping("/penalty/v1/_create")
    @Operation(summary = "Penalise the field supervisor who let a flag pass its time limit", description = "For a reported flag (level above 1), once. "
            + "The engine finds the supervisor from the flag's area. The flag itself stays as it is.")
    ResponseEntity<PenaltyResponse> create(@Valid @RequestBody PenaltyRequest request,
                                           @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        Penalty asked = request.getPenalty();
        if (asked == null || asked.getFlagId() == null) throw new ApiException(400, "MISSING_FIELD", "Say which flag this is about.", "Penalty.flagId");
        if (asked.getTenantId() == null) throw new ApiException(400, "MISSING_FIELD", "Say which state the flag belongs to.", "Penalty.tenantId");
        if (!asked.getTenantId().equals(properties.tenant())) {
            throw new ApiException(400, "TENANT_ID_INVALID", "This flag belongs to another state.", "Penalty.tenantId");
        }
        Penalty given = FlagMapper.penalty(service.give(asked.getFlagId(), asked.getComments(), viewer), properties.tenant());
        return ResponseEntity.accepted().body(PenaltyResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .penalty(given).build());
    }
}
