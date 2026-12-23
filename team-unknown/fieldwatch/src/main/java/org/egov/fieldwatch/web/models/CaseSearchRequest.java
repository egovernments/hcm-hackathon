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

/** Which cases to list, or which ones to open. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class CaseSearchRequest implements RequestInfoHolder {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("Case")
    @NotNull
    @Valid
    private CaseDto.Search flagCase;
}
