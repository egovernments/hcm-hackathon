package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.egov.fieldwatch.api.Dto;
import org.egov.fieldwatch.api.Move;

/** The step to take, as in HCM's complaints service. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
public class Workflow {
    @NotNull
    private Move action;
    private Dto.Reason reasonCode;
    @Size(max = 500)
    private String comments;
}
