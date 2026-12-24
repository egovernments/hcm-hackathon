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
import org.egov.fieldwatch.api.SuggestionService;

/** Reads Suggestion.id, Suggestion.limit and Suggestion.inAreas; the rest of Suggestion is ignored. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SuggestionRequest implements RequestInfoHolder {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("Suggestion")
    @NotNull
    @Valid
    private Suggestion suggestion;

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
        private SuggestionService.Decision action;
        @Size(max = 500)
        private String comments;
    }
}
