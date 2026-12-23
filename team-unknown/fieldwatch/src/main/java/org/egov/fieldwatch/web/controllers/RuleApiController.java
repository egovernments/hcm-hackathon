package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.egov.common.contract.request.RequestInfo;
import org.egov.common.contract.response.ResponseInfo;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.api.ApiException;
import org.egov.fieldwatch.api.RuleService;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.checks.RuleRunner;
import org.egov.fieldwatch.checks.RuleVersion;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.web.models.RequestInfoWrapper;
import org.egov.fieldwatch.web.models.Rule;
import org.egov.fieldwatch.web.models.RuleBulkResponse;
import org.egov.fieldwatch.web.models.RuleDecisionRequest;
import org.egov.fieldwatch.web.models.RulePreviewResponse;
import org.egov.fieldwatch.web.models.RuleRequest;
import org.egov.fieldwatch.web.models.RuleResponse;
import org.egov.fieldwatch.web.models.RuleSearchRequest;
import org.egov.fieldwatch.web.models.SignalResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Rules that can be changed while the engine runs. There is no call to delete one. RuleService holds the rules of the game. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/fieldwatch")
@Tag(name = "DIGIT 2. Rules")
class RuleApiController {
    private final RuleService service;
    private final RuleRunner runner;
    private final FieldWatchProperties properties;

    @PostMapping("/rule/v1/_search")
    @Operation(summary = "List rules, drafts and old versions", description = "Without criteria: the version of each rule that runs now, or that is switched off.")
    ResponseEntity<RuleBulkResponse> search(@Valid @RequestBody RuleSearchRequest request) {
        RuleSearchRequest.Criteria c = request.getRule() == null ? new RuleSearchRequest.Criteria() : request.getRule();
        List<Rule> rules = service.search(orEmpty(c.getId()), orEmpty(c.getStatus()), c.isIncludeHistory()).stream()
                .map(v -> RuleMapper.rule(v, properties.tenant())).toList();
        return ResponseEntity.ok(RuleBulkResponse.builder().responseInfo(info(request.getRequestInfo())).totalCount((long) rules.size()).rules(rules).build());
    }

    @PostMapping("/rule/v1/_create")
    @Operation(summary = "Save a new version as a draft", description = "Nothing changes for supervisors until the draft is approved with _update.")
    ResponseEntity<RuleResponse> create(@Valid @RequestBody RuleRequest request, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        Rule rule = ownState(request.getRule());
        return saved(request.getRequestInfo(), service.draft(RuleMapper.content(rule), rule.getBasedOnVersion(), rule.getReason(), viewer.userId(),
                RuleVersion.ProposedBy.PERSON));
    }

    @PostMapping("/rule/v1/_preview")
    @Operation(summary = "Try a rule on the loaded campaign day", description = "Compares it with the version that runs now. Saves nothing and raises no flags.")
    ResponseEntity<RulePreviewResponse> preview(@Valid @RequestBody RuleRequest request) {
        RuleService.Preview preview = service.preview(RuleMapper.content(ownState(request.getRule())));
        return ResponseEntity.ok(RulePreviewResponse.builder().responseInfo(info(request.getRequestInfo())).preview(RuleMapper.preview(preview)).build());
    }

    @PostMapping("/rule/v1/_update")
    @Operation(summary = "Approve, pause or reject a version", description = "ACTIVATE makes a draft or a paused rule run and replaces the version before it. "
            + "Flags that exist already stay as they are.")
    ResponseEntity<RuleResponse> update(@Valid @RequestBody RuleDecisionRequest request,
                                        @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        Rule rule = ownState(request.getRule());
        if (rule.getId() == null || rule.getVersion() == null) {
            throw new ApiException(400, "MISSING_FIELD", "Say which version of which rule.", "Rule.id", "Rule.version");
        }
        return saved(request.getRequestInfo(), service.decide(rule.getId(), rule.getVersion(), request.getWorkflow().getAction(),
                request.getWorkflow().getComments(), viewer.userId()));
    }

    @PostMapping("/signal/v1/_search")
    @Operation(summary = "What a rule can measure, with the allowed ranges")
    ResponseEntity<SignalResponse> signals(@RequestBody RequestInfoWrapper request) {
        return ResponseEntity.ok(SignalResponse.builder().responseInfo(info(request.getRequestInfo()))
                .signals(runner.signals().stream().map(s -> RuleMapper.signal(s.info())).toList()).build());
    }

    private Rule ownState(Rule rule) {
        if (rule.getTenantId() != null && !rule.getTenantId().equals(properties.tenant())) {
            throw new ApiException(400, "TENANT_ID_INVALID", "This rule belongs to another state.", "Rule.tenantId");
        }
        return rule;
    }

    private ResponseEntity<RuleResponse> saved(RequestInfo asked, RuleVersion version) {
        return ResponseEntity.accepted().body(RuleResponse.builder().responseInfo(info(asked)).rule(RuleMapper.rule(version, properties.tenant())).build());
    }

    private static ResponseInfo info(RequestInfo asked) {
        return ResponseInfoFactory.createResponseInfo(asked, true);
    }

    private static <T> Set<T> orEmpty(Set<T> values) {
        return values == null ? Set.of() : values;
    }
}
