package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonPropertyDescription;
import java.util.List;
import java.util.Optional;

/** The fixed format Claude must answer in. The standard analysis uses it too, so both pass the same checks. */
public record Reply(@JsonPropertyDescription("Most important first. Empty when nothing is worth a supervisor's time.") List<Item> insights) {

    public enum Type { FREQUENT, COMPLEX_CASE, SIMILAR_OR_DUPLICATE, WEAK_CLOSURE, SUPPORT_NEEDED, EARLY_WARNING, FALSE_ALARM_PATTERN }

    public enum Confidence { LOW, MEDIUM, HIGH }

    public record Item(
            Type type,
            @JsonPropertyDescription("At most 12 words") String title,
            @JsonPropertyDescription("What the flags show together, in 1 to 3 short sentences") String summary,
            @JsonPropertyDescription("The most likely cause, and the most likely innocent one") String likelyCause,
            @JsonPropertyDescription("One thing the supervisor can do today, while the campaign runs") String suggestedAction,
            @JsonPropertyDescription("One or two kind sentences the supervisor can say to the team") String coaching,
            Confidence confidence,
            @JsonPropertyDescription("The ref of every flag this insight is about, such as F12") List<String> flags,
            @JsonPropertyDescription("Only for SUPPORT_NEEDED: the supervisor's label, such as S2") Optional<String> supervisor) {}
}
