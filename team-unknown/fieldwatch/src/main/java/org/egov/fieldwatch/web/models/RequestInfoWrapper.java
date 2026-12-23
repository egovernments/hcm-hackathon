package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.request.RequestInfo;

/** The body of a call that needs nothing but the signed-in user. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class RequestInfoWrapper implements RequestInfoHolder {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;
}
