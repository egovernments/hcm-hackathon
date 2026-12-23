package org.egov.fieldwatch.web.models;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
/** A pattern across flags. To decide about one, send its id; the engine ignores the rest. */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
@JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
@Schema(name = "DigitInsight")
public class Insight {
    @NotNull
    private Long id;
    private String type;
    private Integer priority;
    private String confidence;
    private String title;
    private String summary;
    private String likelyCause;
    private String suggestedAction;
    private String coaching;
    private String areaPath;
    private List<Long> flagIds;
    @Schema(description = "A supervisor, never a field worker")
    private String aboutUser;
    @Schema(description = "CLAUDE or STANDARD, so nobody mistakes plain counting for AI")
    private String source;
    private String status;
    private String reasonCode;
    private String comments;
    private String decidedBy;
    private Long decidedAt;
    private Long createdAt;
}
