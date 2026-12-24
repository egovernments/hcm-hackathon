package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** A penalty for the field supervisor who let a flag pass its time limit. A request reads flagId, tenantId and comments; the rest is ignored. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
public class Penalty {
    private Long flagId;
    private String tenantId;
    private String supervisorId;
    @Schema(description = "The name to show. The same as the id, until names come from HCM's project staff")
    private String supervisorName;
    private String givenBy;
    private String givenByName;
    @Schema(description = "Campaign time, in milliseconds")
    private Long givenAt;
    @Size(max = 500)
    private String comments;
}
