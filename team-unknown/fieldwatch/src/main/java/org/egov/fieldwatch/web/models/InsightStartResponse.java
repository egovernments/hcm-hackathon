package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.response.ResponseInfo;
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class InsightStartResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    /** Districts whose analysis began. 0 when each of them is still running. */
    @JsonProperty("started")
    private int started;
}
