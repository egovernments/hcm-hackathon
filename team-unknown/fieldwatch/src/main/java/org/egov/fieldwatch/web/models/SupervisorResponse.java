package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.common.contract.response.ResponseInfo;

/** Who is signed in, and which areas they look after. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SupervisorResponse {
    @JsonProperty("ResponseInfo")
    private ResponseInfo responseInfo;

    @JsonProperty("Supervisor")
    private Supervisor supervisor;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public static class Supervisor {
        private String userName;
        private String tenantId;
        private List<String> roles;
        private List<Assignment> assignments;
    }

    /** One area, with the user's level there: 1 field, 2 district, 3 campaign. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    @Schema(name = "DigitAssignment")
    public static class Assignment {
        private String areaPath;
        private String areaName;
        private int level;
        private String role;
    }
}
