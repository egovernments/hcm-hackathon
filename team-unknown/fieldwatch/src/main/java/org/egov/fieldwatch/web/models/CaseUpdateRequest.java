package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.request.RequestInfo;
import org.egov.fieldwatch.api.CaseDto;

/** With a workflow, the flags of the case that were sent move one step. Without it, flags are only taken out. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class CaseUpdateRequest implements RequestInfoHolder {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("Case")
    @NotNull
    @Valid
    private CaseDto.Decision flagCase;

    @JsonProperty("workflow")
    @Valid
    private Workflow workflow;
}
