package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.request.RequestInfo;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class ActivitySearchRequest implements RequestInfoHolder {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("Activity")
    @NotNull
    @Valid
    private ActivitySearch activity;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ActivitySearch {
        @JsonProperty("flagId")
        @NotNull
        private Long flagId;
    }
}
