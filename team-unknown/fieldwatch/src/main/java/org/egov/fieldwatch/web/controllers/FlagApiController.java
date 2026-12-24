package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.egov.common.models.core.URLParams;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.api.ApiException;
import org.egov.fieldwatch.api.Dto;
import org.egov.fieldwatch.api.FlagFilter;
import org.egov.fieldwatch.api.FlagService;
import org.egov.fieldwatch.api.LiveUpdates;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.auth.Viewers;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.web.models.ActivityResponse;
import org.egov.fieldwatch.web.models.ActivitySearchRequest;
import org.egov.fieldwatch.web.models.Flag;
import org.egov.fieldwatch.web.models.FlagBulkResponse;
import org.egov.fieldwatch.web.models.FlagRequest;
import org.egov.fieldwatch.web.models.FlagResponse;
import org.egov.fieldwatch.web.models.FlagSearch;
import org.egov.fieldwatch.web.models.FlagSearchRequest;
import org.egov.fieldwatch.web.models.RequestInfoWrapper;
import org.egov.fieldwatch.web.models.SummaryResponse;
import org.egov.fieldwatch.web.models.Workflow;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** Flags in the style of the HCM services. Only unpacks and packs: FlagService holds the rules, and the old calls use the same one. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/flag")
@Tag(name = "DIGIT 1. Flags")
class FlagApiController {
    private final FlagService service;
    private final LiveUpdates live;
    private final Viewers viewers;
    private final FieldWatchProperties properties;

    // The body comes first in every method: reading it checks the token, before anything else is looked at.
    @PostMapping("/v1/_search")
    @Operation(summary = "List flags, most urgent first. With ids, each flag comes back in full")
    ResponseEntity<FlagBulkResponse> search(@Valid @RequestBody FlagSearchRequest request, @Valid @ModelAttribute URLParams url,
                                            @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        FlagSearch f = request.getFlag();
        FlagFilter filter = new FlagFilter(orEmpty(f.getId()), orEmpty(f.getRuleId()), orEmpty(f.getStatus()), orEmpty(f.getSeverity()), f.getAreaPath(),
                f.getEscalated(), f.getFromDay(), f.getToDay(), url.getLastChangedSince() == null ? null : Instant.ofEpochMilli(url.getLastChangedSince()),
                orEmpty(f.getAnalysisId()));
        Dto.FlagPage page = service.search(filter, f.getSortBy() == FlagSearch.Sort.SUGGESTED, url.getLimit(), url.getOffset(), viewer);
        List<Flag> flags = filter.ids().isEmpty() ? page.items().stream().map(FlagMapper::row).toList()
                : page.items().stream().map(item -> FlagMapper.full(service.get(item.id(), viewer))).toList();
        return ResponseEntity.ok(FlagBulkResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .totalCount(page.total()).suggestedOrder(page.suggestedOrder()).flags(flags).build());
    }

    @PostMapping("/v1/_update")
    @Operation(summary = "Move a flag one step, or save what is known about it", description = "Reads Flag.id, tenantId, rowVersion and context. "
            + "Without workflow only the context is saved. " + Dto.CONTEXT_HELP)
    ResponseEntity<FlagResponse> update(@Valid @RequestBody FlagRequest request, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        Flag flag = request.getFlag();
        if (!Objects.equals(flag.getTenantId(), properties.tenant())) {
            throw new ApiException(400, "TENANT_ID_INVALID", "This flag belongs to another state.", "Flag.tenantId");
        }
        Workflow step = request.getWorkflow();
        if (step == null && flag.getContext() == null) {
            throw new ApiException(400, "MISSING_FIELD", "Send a workflow, a context or both.", "workflow", "Flag.context");
        }
        Dto.Flag saved = step == null ? service.updateContext(flag.getId(), new Dto.ContextRequest(flag.getRowVersion(), flag.getContext()), viewer)
                : service.transition(flag.getId(), new Dto.TransitionRequest(step.getAction(), flag.getRowVersion(), step.getComments(),
                        step.getReasonCode(), flag.getContext()), viewer);
        return ResponseEntity.accepted().body(FlagResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .flag(FlagMapper.full(saved)).build());
    }

    @PostMapping("/summary/v1/_search")
    @Operation(summary = "Open flags in total and per area")
    ResponseEntity<SummaryResponse> summary(@RequestBody RequestInfoWrapper request,
                                            @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return ResponseEntity.ok(SummaryResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .summary(FlagMapper.summary(service.summary(viewer))).build());
    }

    @PostMapping("/activity/v1/_search")
    @Operation(summary = "The worker's day in hourly counts")
    ResponseEntity<ActivityResponse> activity(@Valid @RequestBody ActivitySearchRequest request,
                                              @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return ResponseEntity.ok(ActivityResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .activity(FlagMapper.activity(service.activity(request.getActivity().getFlagId(), viewer))).build());
    }

    @PostMapping(value = "/v1/_stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    @Operation(summary = "Stays open and tells which flags changed", description = "Read it with fetch: EventSource cannot send a POST. "
            + "Ends when the user signs out. 503 when too many are open: refresh on a timer instead.")
    ResponseEntity<SseEmitter> stream(@RequestBody RequestInfoWrapper request, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        String token = request.getRequestInfo().getAuthToken();
        return live.answer(viewer, () -> viewers.find(token), FlagMapper::change);
    }

    private static <T> Set<T> orEmpty(Set<T> values) {
        return values == null ? Set.of() : values;
    }
}
