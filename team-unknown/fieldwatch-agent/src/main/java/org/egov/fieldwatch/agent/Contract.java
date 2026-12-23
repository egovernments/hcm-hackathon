package org.egov.fieldwatch.agent;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonPropertyDescription;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.Map;

/**
 * The shapes of openapi.yaml. Every request is a fixed list of masked fields, and any other field is refused.
 * A count is a number, or the text "under 5" for 1 to 4.
 */
final class Contract {
    private static final String COUNT = "\\d{1,9}|under 5";

    enum Severity { high, medium, low }

    enum Band { UP_TO_1_5X, UP_TO_2X, UP_TO_3X, OVER_3X, LIMIT_ZERO }

    enum Nearby { ONE, FEW, MANY }

    enum History { OFTEN_CONFIRMED, OFTEN_DISMISSED, MIXED, LITTLE }

    enum Priority { FIRST, NORMAL, LATER }

    enum Because { FAR_ABOVE_LIMIT, JUST_ABOVE_LIMIT, OFTEN_CONFIRMED, OFTEN_DISMISSED, LITTLE_HISTORY, SEVERAL_RULES, MANY_NEARBY, HIGH_SEVERITY }

    enum OptionKind { NEW_RULE, CHANGE_LIMIT }

    enum SignalKind { PATTERN, RULE }

    enum ComparedWith { LAST_CAMPAIGN, OTHER_AREAS }

    private Contract() {}

    // ---- Order of flags, during a campaign ----

    record RuleHistory(@NotNull @Size(max = 40) String rule, @NotNull @Size(max = 200) String title, @NotNull @Size(max = 300) String innocentReason,
                       @NotNull @Pattern(regexp = COUNT) String confirmed, @NotNull @Pattern(regexp = COUNT) String dismissed,
                       @NotNull Map<@Pattern(regexp = "[A-Z_]{2,40}") String, @Pattern(regexp = COUNT) String> dismissalReasons) {}

    record MaskedFlag(@NotNull @Pattern(regexp = "F\\d{1,3}") String ref, @NotNull @Size(max = 40) String rule, @NotNull Severity severity,
                      @NotNull Band band, @NotNull Integer otherRulesToday, @NotNull Nearby sameRuleNearby, @NotNull History history) {}

    record FlagRequest(@NotNull @Size(max = 100) List<@Valid @NotNull RuleHistory> rules,
                       @NotEmpty @Size(max = 100) List<@Valid @NotNull MaskedFlag> flags) {}

    /** The model writes the fields in this order, here and in the other answers. When it had to judge before naming the flag, it often sent a placeholder. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    record Assessment(@JsonPropertyDescription("The ref of the flag, such as F2") String ref, Priority priority,
                      @JsonPropertyDescription("One to three reasons that are true for this flag") @NotEmpty List<Because> because) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Assessments(@NotEmpty @JsonPropertyDescription("One for every flag") List<Assessment> assessments) {}

    // ---- Advice for the next day ----

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Signal(@NotNull @Pattern(regexp = "S\\d{1,4}") String ref, @NotNull Boolean standsOut, @NotNull SignalKind kind, @NotNull @Size(max = 200) String title,
                  @Size(max = 300) String measures, @Size(max = 300) String innocentReason, Integer typicalHere, Integer usual, Integer usualHigh,
                  @Pattern(regexp = COUNT) String workersAbove, @Pattern(regexp = COUNT) String flagged, @Pattern(regexp = COUNT) String stillOpen,
                  @Pattern(regexp = COUNT) String confirmedBefore, @Pattern(regexp = COUNT) String dismissedBefore) {}

    record AreaDay(@NotNull @Pattern(regexp = "A\\d{1,3}") String ref, @NotNull Integer workers,
                   @NotEmpty @Size(max = 50) List<@Valid @NotNull Signal> signals) {}

    record DayRequest(@NotNull ComparedWith comparedWith, @NotEmpty @Size(max = 20) List<@Valid @NotNull AreaDay> areas) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Advice(@JsonPropertyDescription("The ref of the area, such as A1") String area,
                  @JsonPropertyDescription("The refs of the signals it is about, such as S3") List<String> signals,
                  @JsonPropertyDescription("At most 8 words") String title,
                  @JsonPropertyDescription("One or two short sentences") String message,
                  @JsonPropertyDescription("One thing the supervisor can do this morning") String step) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    record DayAdvice(@NotEmpty @JsonPropertyDescription("At least one for every area with a signal that stands out") List<Advice> advice) {}

    // ---- Rules for the next campaign ----

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Limit(@NotNull Integer limit, @Pattern(regexp = COUNT) String wouldFlag, @Pattern(regexp = COUNT) String falseAlarmsAvoided,
                 @Pattern(regexp = COUNT) String confirmedKept) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record RuleOption(@NotNull @Pattern(regexp = "C\\d{1,3}") String ref, @NotNull OptionKind kind, @NotNull @Size(max = 200) String title,
                      @NotNull @Size(max = 300) String measures, Integer limitNow, Integer typical, @Pattern(regexp = COUNT) String confirmed,
                      @Pattern(regexp = COUNT) String dismissed, Map<@Pattern(regexp = "[A-Z_]{2,40}") String, @Pattern(regexp = COUNT) String> dismissalReasons,
                      @NotEmpty @Size(max = 10) List<@Valid @NotNull Limit> limits) {}

    record RuleRequest(@NotNull Integer workerDays, @NotEmpty @Size(max = 100) List<@Valid @NotNull RuleOption> options) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    record RuleChoice(@JsonPropertyDescription("The ref of the option, such as C2") String ref,
                      @JsonPropertyDescription("One of the option's limits, exactly as given") Integer limit, Severity severity,
                      @JsonPropertyDescription("One or two short sentences for the campaign manager") String reason) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    record RuleChoices(@JsonPropertyDescription("Empty when no option is worth suggesting") List<RuleChoice> rules) {}

    /** Every error looks like this. The message never holds request data or the model's words. */
    record ErrorBody(String code, String message) {}
}
