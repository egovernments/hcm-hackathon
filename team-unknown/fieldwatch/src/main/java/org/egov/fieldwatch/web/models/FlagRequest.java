package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.request.RequestInfo;

/** With a workflow the flag moves one step. Without it only the context is saved. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class FlagRequest implements RequestInfoHolder {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("Flag")
    @NotNull
    @Valid
    private Flag flag;

    @JsonProperty("workflow")
    @Valid
    private Workflow workflow;
}
