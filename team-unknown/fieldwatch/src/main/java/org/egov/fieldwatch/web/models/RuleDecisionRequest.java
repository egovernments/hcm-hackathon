package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.request.RequestInfo;
import org.egov.fieldwatch.api.RuleService;

/** Approve, pause or reject one version. Reads Rule.id and Rule.version; the rest of Rule is ignored. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class RuleDecisionRequest implements RequestInfoHolder {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("Rule")
    @NotNull
    @Valid
    private Rule rule;

    @JsonProperty("workflow")
    @NotNull
    @Valid
    private Step workflow;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Step {
        @NotNull
        private RuleService.Decision action;
        @Size(max = 500)
        private String comments;
    }
}
