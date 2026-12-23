package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import org.egov.common.models.core.URLParams;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.api.ApiException;
import org.egov.fieldwatch.api.CaseDto;
import org.egov.fieldwatch.api.CaseService;
import org.egov.fieldwatch.api.Dto;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.web.models.CaseBulkResponse;
import org.egov.fieldwatch.web.models.CaseSearchRequest;
import org.egov.fieldwatch.web.models.CaseUpdateRequest;
import org.egov.fieldwatch.web.models.CaseUpdateResponse;
import org.egov.fieldwatch.web.models.Workflow;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Flags that belong together. Only unpacks and packs: CaseService holds the rules. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/case")
@Tag(name = "DIGIT 2. Cases")
class CaseApiController {
    private final CaseService service;
    private final FieldWatchProperties properties;

    @PostMapping("/v1/_search")
    @Operation(summary = "List open cases and single flags by heading. With ids, each case comes back with its flags and a sample")
    ResponseEntity<CaseBulkResponse> search(@Valid @RequestBody CaseSearchRequest request, @Valid @ModelAttribute URLParams url,
                                            @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        CaseDto.Page page = service.search(request.getFlagCase(), url.getLimit(), url.getOffset(), viewer);
        return ResponseEntity.ok(CaseBulkResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .totalCount(page.total()).lanes(page.lanes()).cases(page.items()).build());
    }

    @PostMapping("/v1/_update")
    @Operation(summary = "One decision for the flags of a case, or take flags out of it", description = "Only the flags that are sent are decided. "
            + "One that changed in the meantime is skipped and named. " + Dto.CONTEXT_HELP)
    ResponseEntity<CaseUpdateResponse> update(@Valid @RequestBody CaseUpdateRequest request,
                                              @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        CaseDto.Decision decision = request.getFlagCase();
        if (!Objects.equals(decision.tenantId(), properties.tenant())) {
            throw new ApiException(400, "TENANT_ID_INVALID", "This case belongs to another state.", "Case.tenantId");
        }
        Workflow step = request.getWorkflow();
        if (isEmpty(step == null ? decision.takeOut() : decision.flags())) {
            throw new ApiException(400, "MISSING_FIELD", "Say which flags this is about.", step == null ? "Case.takeOut" : "Case.flags");
        }
        CaseDto.Result result = service.decide(decision, step == null ? null
                : new Dto.TransitionRequest(step.getAction(), 0, step.getComments(), step.getReasonCode(), null), viewer);
        return ResponseEntity.accepted().body(CaseUpdateResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .decided(result.decided()).skipped(result.skipped()).takenOut(result.takenOut()).flagCase(result.after()).build());
    }

    private static boolean isEmpty(List<?> values) {
        return values == null || values.isEmpty();
    }
}
