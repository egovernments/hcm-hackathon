package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.Valid;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.request.RequestInfo;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PenaltyRequest implements RequestInfoHolder {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("Penalty")
    @Valid
    private Penalty penalty;
}
