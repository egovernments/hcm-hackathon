package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/** A campaign, with the names of HCM's campaign manager. To open one, only campaignNumber is needed. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
public class Campaign {
    private String tenantId;
    @NotBlank
    private String campaignNumber;
    @Schema(description = "Null when it is not known yet. The same for projectType and the dates")
    private String campaignName;
    @Schema(description = "As HCM saves it, such as MR-DN or SMC-VAS")
    private String projectType;
    private String timezone;
    @Schema(description = "First moment of the campaign in milliseconds, from HCM")
    private Long startDate;
    @Schema(description = "Last moment of the campaign in milliseconds, from HCM")
    private Long endDate;
    @Schema(description = "Whether FieldWatch checks this campaign, so it can be opened")
    private Boolean running;
}
