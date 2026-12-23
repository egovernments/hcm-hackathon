package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.response.ResponseInfo;

/** The answer of a call that has nothing else to say. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class EmptyResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;
}
