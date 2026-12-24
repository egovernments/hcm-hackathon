package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.egov.common.contract.request.RequestInfo;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.ai.RuleLearning;
import org.egov.fieldwatch.api.SuggestionService;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.engine.AreaNames;
import org.egov.fieldwatch.web.models.RequestInfoWrapper;
import org.egov.fieldwatch.web.models.Suggestion;
import org.egov.fieldwatch.web.models.SuggestionBulkResponse;
import org.egov.fieldwatch.web.models.SuggestionRequest;
import org.egov.fieldwatch.web.models.SuggestionResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Rules learned from a finished campaign. Only a campaign manager sees them and decides. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/suggestion")
@Tag(name = "DIGIT 6. Learned rules")
class SuggestionApiController {
    private final RuleLearning learning;
    private final SuggestionService service;
    private final AreaNames names;

    @PostMapping("/v1/_search")
    @Operation(summary = "Suggested rules, what was decided, and how far the analysis is")
    ResponseEntity<SuggestionBulkResponse> search(@RequestBody RequestInfoWrapper request) {
        return ResponseEntity.ok(all(request.getRequestInfo()));
    }

    @PostMapping("/v1/_create")
    @Operation(summary = "Analyse the campaign now", description = "Answers at once. Search again until lastRun.status is DONE or FAILED. "
            + "Replaces suggestions nobody has decided on. 503 when an analysis is already running.")
    ResponseEntity<SuggestionBulkResponse> create(@RequestBody RequestInfoWrapper request,
                                                  @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        service.start(viewer);
        return ResponseEntity.accepted().body(all(request.getRequestInfo()));
    }

    @PostMapping("/v1/_update")
    @Operation(summary = "Accept or reject a suggested rule", description = "An accepted rule is saved as a draft, see /fieldwatch/rule/v1/_search, and runs once "
            + "the engine runs another campaign. REJECT needs comments. Suggestion.inAreas: the areas to use the limit in, from evidence.areas; "
            + "empty for every area. A limit with allAreas false needs areas.")
    ResponseEntity<SuggestionResponse> update(@Valid @RequestBody SuggestionRequest request,
                                              @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        Suggestion asked = request.getSuggestion();
        SuggestionRequest.Step step = request.getWorkflow();
        var decided = service.decide(asked.getId(), step.getAction(), asked.getLimit(), asked.getInAreas(), step.getComments(), viewer);
        return ResponseEntity.accepted().body(SuggestionResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .suggestion(SuggestionMapper.suggestion(decided, names)).build());
    }

    private SuggestionBulkResponse all(RequestInfo asked) {
        // The run first: an analysis that finishes in between must not look done with its suggestions missing.
        SuggestionBulkResponse.Run run = learning.lastRun().map(SuggestionMapper::run).orElse(null);
        List<Suggestion> found = learning.suggestions().stream().map(s -> SuggestionMapper.suggestion(s, names)).toList();
        return SuggestionBulkResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(asked, true)).totalCount((long) found.size())
                .campaignNumber(learning.campaign()).campaignType(learning.campaignType()).ready(learning.isReady()).aiOn(learning.hasAgent())
                .lastRun(run).areaRules(learning.areaRules()).suggestions(found)
                .memory(learning.memory().stream().map(SuggestionMapper::learned).toList()).build();
    }
}
