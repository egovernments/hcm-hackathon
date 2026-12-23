package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonPropertyDescription;
import java.util.List;

/**
 * The AI behind the end-of-campaign analysis. It can be taken out: without one the engine chooses by counting, and no check
 * needs it. It gets the {@link MaskedBrief} and nothing else.
 */
public interface LearningModel {
    @JsonIgnoreProperties(ignoreUnknown = true)
    record Pick(@JsonPropertyDescription("The ref of the option, such as C2") String ref,
                @JsonPropertyDescription("One of the option's limits, exactly as given") Integer limit,
                @JsonPropertyDescription("high, medium or low") String severity,
                @JsonPropertyDescription("One or two short sentences for the campaign manager") String reason) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Picks(@JsonPropertyDescription("Empty when no option is worth suggesting") List<Pick> rules) {}

    boolean isOn();

    /** @throws InsightModel.Unavailable when there is no usable answer */
    Picks pick(String brief);
}
