package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.request.RequestInfo;

/** As HCM's user service takes it. The token in RequestInfo is the one that stops working. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class LogoutRequest implements RequestInfoHolder {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("access_token")
    private String accessToken;
}
