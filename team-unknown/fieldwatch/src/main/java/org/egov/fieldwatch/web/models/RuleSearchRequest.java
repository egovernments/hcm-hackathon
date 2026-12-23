package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.util.Set;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.request.RequestInfo;
import org.egov.fieldwatch.checks.RuleVersion;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class RuleSearchRequest implements RequestInfoHolder {
    @JsonProperty("RequestInfo")
    private RequestInfo requestInfo;

    @JsonProperty("Rule")
    @Valid
    private Criteria rule;

    /** Without a status: the version of each rule that runs now, or that is switched off. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Criteria {
        @Size(max = 50)
        private Set<String> id;
        private Set<RuleVersion.Status> status;
        private boolean includeHistory;
    }
}
