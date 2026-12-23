package org.egov.fieldwatch.agent.web.models;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonPropertyDescription;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

/**
 * The shapes of openapi.yaml. Every request is a fixed list of masked fields, and any other field is refused.
 * A count is a number, or the text "under 5" for 1 to 4. Answers are checked against their limits before they are sent back.
 */
public final class Contract {
    private static final String COUNT = "\\d{1,9}|under 5";
    private static final String CODE = "[A-Z_]{1,40}";
    private static final String RULE = "[A-Za-z0-9_.-]{1,40}";
    /** At most 3 other rules on a worker's day are sent, as the engine counts them. */
    private static final int MOST_OTHER_RULES = 3;
    /** Areas with fewer workers are never sent, so nobody can be picked out. */
    private static final int FEWEST_WORKERS = 5;

    public enum Severity { high, medium, low }

    public enum Band { UP_TO_1_5X, UP_TO_2X, UP_TO_3X, OVER_3X, LIMIT_ZERO }

    public enum Nearby { ONE, FEW, MANY }

    public enum History { OFTEN_CONFIRMED, OFTEN_DISMISSED, MIXED, LITTLE }

    public enum Priority { FIRST, NORMAL, LATER }

    public enum Because { FAR_ABOVE_LIMIT, JUST_ABOVE_LIMIT, OFTEN_CONFIRMED, OFTEN_DISMISSED, LITTLE_HISTORY, SEVERAL_RULES, MANY_NEARBY, HIGH_SEVERITY }

    public enum OptionKind { NEW_RULE, CHANGE_LIMIT }

    public enum SignalKind { PATTERN, RULE }

    public enum ComparedWith { LAST_CAMPAIGN, OTHER_AREAS }

    public enum InsightType { FREQUENT, COMPLEX_CASE, SIMILAR_OR_DUPLICATE, WEAK_CLOSURE, SUPPORT_NEEDED, EARLY_WARNING, FALSE_ALARM_PATTERN }

    public enum Confidence { LOW, MEDIUM, HIGH }

    public enum Show { FLAGS, WORKERS, AREAS, SUBAREAS, SUPERVISORS, PROBLEMS, DAYS, STATUSES, SEVERITIES, DISMISSAL_REASONS, OUTSIDE, NOTHING }

    public enum Sort { USUAL, NEWEST, OLDEST, LARGEST, FEWEST }

    public enum State { ANY, OPEN, NOT_STARTED, IN_REVIEW, CONFIRMED, CLOSED, DISMISSED }

    public enum HowSerious { ANY, HIGH, MEDIUM, LOW }

    public enum CaseKind { AREA, WORKER }

    /** Why the flags of a case may have a harmless reason: the engine's dismissal reasons, or UNCLEAR. */
    public enum Cause { BULK_ENTRY, GPS_ERROR, APPROVED_HOURS, SHARED_DEVICE, AREA_CHANGED, THRESHOLD_TOO_STRICT, UNCLEAR }

    private Contract() {}

    // ---- Order of flags, during a campaign ----

    public record RuleHistory(@NotNull @Pattern(regexp = RULE) String rule, @NotNull @Size(max = 200) String title, @NotNull @Size(max = 300) String innocentReason,
                              @NotNull @Pattern(regexp = COUNT) String confirmed, @NotNull @Pattern(regexp = COUNT) String dismissed,
                              @NotNull Map<@Pattern(regexp = CODE) String, @Pattern(regexp = COUNT) String> dismissalReasons) {}

    public record MaskedFlag(@NotNull @Pattern(regexp = "F\\d{1,3}") String ref, @NotNull @Pattern(regexp = RULE) String rule, @NotNull Severity severity,
                             @NotNull Band band, @NotNull @Min(0) @Max(MOST_OTHER_RULES) Integer otherRulesToday, @NotNull Nearby sameRuleNearby,
                             @NotNull History history) {}

    public record FlagRequest(@NotNull @Size(max = 100) List<@Valid @NotNull RuleHistory> rules,
                              @NotEmpty @Size(max = 100) List<@Valid @NotNull MaskedFlag> flags) {}

    /** The model writes the fields in this order, here and in the other answers. When it had to judge before naming the flag, it often sent a placeholder. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Assessment(@JsonPropertyDescription("The ref of the flag, such as F2") @Pattern(regexp = "F\\d{1,3}") String ref, Priority priority,
                             @JsonPropertyDescription("One to three reasons that are true for this flag") @NotEmpty @Size(max = 3) List<Because> because) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Assessments(@NotEmpty @JsonPropertyDescription("One for every flag") List<@Valid Assessment> assessments) {}

    // ---- Advice for the next day ----

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Signal(@NotNull @Pattern(regexp = "S\\d{1,4}") String ref, @NotNull Boolean standsOut, @NotNull SignalKind kind, @NotNull @Size(max = 200) String title,
                         @Size(max = 300) String measures, @Size(max = 300) String innocentReason, @PositiveOrZero Integer typicalHere,
                         @PositiveOrZero Integer usual, @PositiveOrZero Integer usualHigh,
                         @Pattern(regexp = COUNT) String workersAbove, @Pattern(regexp = COUNT) String flagged, @Pattern(regexp = COUNT) String stillOpen,
                         @Pattern(regexp = COUNT) String confirmedBefore, @Pattern(regexp = COUNT) String dismissedBefore) {}

    public record AreaDay(@NotNull @Pattern(regexp = "A\\d{1,3}") String ref, @NotNull @Min(FEWEST_WORKERS) Integer workers,
                          @NotEmpty @Size(max = 50) List<@Valid @NotNull Signal> signals) {}

    public record DayRequest(@NotNull ComparedWith comparedWith, @NotEmpty @Size(max = 20) List<@Valid @NotNull AreaDay> areas) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Advice(@JsonPropertyDescription("The ref of the area, such as A1") @Pattern(regexp = "A\\d{1,3}") String area,
                         @JsonPropertyDescription("The refs of the signals it is about, such as S3") @Size(max = 50) List<@Pattern(regexp = "S\\d{1,4}") String> signals,
                         @JsonPropertyDescription("At most 8 words") @Size(max = 90) String title,
                         @JsonPropertyDescription("One or two short sentences") @Size(max = 350) String message,
                         @JsonPropertyDescription("One thing the supervisor can do this morning") @Size(max = 250) String step) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record DayAdvice(@NotEmpty @JsonPropertyDescription("At least one for every area with a signal that stands out") List<@Valid Advice> advice) {}

    // ---- Rules for the next campaign ----

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Limit(@NotNull Integer limit, @Pattern(regexp = COUNT) String wouldFlag, @Pattern(regexp = COUNT) String falseAlarmsAvoided,
                        @Pattern(regexp = COUNT) String confirmedKept) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record RuleOption(@NotNull @Pattern(regexp = "C\\d{1,3}") String ref, @NotNull OptionKind kind, @NotNull @Size(max = 200) String title,
                             @NotNull @Size(max = 300) String measures, Integer limitNow, Integer typical, @Pattern(regexp = COUNT) String confirmed,
                             @Pattern(regexp = COUNT) String dismissed, Map<@Pattern(regexp = CODE) String, @Pattern(regexp = COUNT) String> dismissalReasons,
                             @NotEmpty @Size(max = 10) List<@Valid @NotNull Limit> limits) {}

    public record RuleRequest(@NotNull @PositiveOrZero Integer workerDays, @NotEmpty @Size(max = 100) List<@Valid @NotNull RuleOption> options) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record RuleChoice(@JsonPropertyDescription("The ref of the option, such as C2") @Pattern(regexp = "C\\d{1,3}") String ref,
                             @JsonPropertyDescription("One of the option's limits, exactly as given") Integer limit, Severity severity,
                             @JsonPropertyDescription("One or two short sentences for the campaign manager") @Size(max = 400) String reason) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record RuleChoices(@JsonPropertyDescription("Empty when no option is worth suggesting") List<@Valid RuleChoice> rules) {}

    // ---- Insights for one district ----
    // Workers, supervisors and areas are labels made for this one request (W1, S1, A1). What supervisors wrote is never part of it.

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record RuleFact(@NotNull @Pattern(regexp = RULE) String rule, @Size(max = 200) String title, @Size(max = 500) String explanation,
                           @Size(max = 300) String innocentReason, @PositiveOrZero long flags, @PositiveOrZero long open, @PositiveOrZero long closed,
                           @PositiveOrZero long dismissed, Map<@Pattern(regexp = CODE) String, @PositiveOrZero Long> dismissalReasons) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record AreaFact(@NotNull @Pattern(regexp = "A\\d{1,4}") String area, @Pattern(regexp = "A\\d{1,4}") String inside, @PositiveOrZero long flags) {}

    public record SupervisorFact(@NotNull @Pattern(regexp = "S\\d{1,4}") String supervisor, @PositiveOrZero long flags, @PositiveOrZero long finished,
                                 @PositiveOrZero long dismissed, @PositiveOrZero long reviewStartedLate, @PositiveOrZero long finishedLate,
                                 @PositiveOrZero long finishedWithoutContact) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record FlagFact(@NotNull @Pattern(regexp = "F\\d{1,4}") String ref, @NotNull @Pattern(regexp = RULE) String rule, @NotNull Severity severity,
                           @Min(0) @Max(9) int level, @Pattern(regexp = "W\\d{1,5}") String worker, @Pattern(regexp = "A\\d{1,4}") String area,
                           @Pattern(regexp = "S\\d{1,4}") String supervisor, @PositiveOrZero long daysAgo, @Min(0) @Max(23) int hour,
                           BigDecimal measured, BigDecimal limit, @NotNull @Pattern(regexp = CODE) String status,
                           boolean reviewStartedLate, boolean finishedLate, @PositiveOrZero Long minutesToReview, @PositiveOrZero Long minutesToFinish,
                           @Pattern(regexp = CODE) String dismissalReason, @Pattern(regexp = CODE) String contactMade, @Pattern(regexp = CODE) String actionType,
                           Boolean findingWritten, Boolean outcomeWritten) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record EarlierInsight(@NotNull InsightType type, @Size(max = 200) String title, @Pattern(regexp = "A\\d{1,4}") String area,
                                 @Size(max = 50) List<@Pattern(regexp = RULE) String> rules, @NotNull @Pattern(regexp = CODE) String decision,
                                 @Pattern(regexp = CODE) String reason, @PositiveOrZero long similarFlagsSince) {}

    public record InsightRequest(@NotNull @Size(max = 200) List<@Valid @NotNull RuleFact> rules, @NotNull @Size(max = 5000) List<@Valid @NotNull AreaFact> areas,
                                 @NotNull @Size(max = 2000) List<@Valid @NotNull SupervisorFact> supervisors,
                                 @NotEmpty @Size(max = 1000) List<@Valid @NotNull FlagFact> flags, @PositiveOrZero long olderFlagsLeftOut,
                                 @NotNull @Size(max = 100) List<@Valid @NotNull EarlierInsight> earlierInsights) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Insight(InsightType type,
                          @JsonPropertyDescription("At most 12 words") @Size(max = 120) String title,
                          @JsonPropertyDescription("What the flags show together, in 1 to 3 short sentences") @Size(max = 600) String summary,
                          @JsonPropertyDescription("The most likely cause, and the most likely innocent one") @Size(max = 400) String likelyCause,
                          @JsonPropertyDescription("One thing the supervisor can do today, while the campaign runs") @Size(max = 300) String suggestedAction,
                          @JsonPropertyDescription("One or two kind sentences the supervisor can say to the team") @Size(max = 300) String coaching,
                          Confidence confidence,
                          @JsonPropertyDescription("The ref of every flag this insight is about, such as F12") @Size(max = 300) List<@Pattern(regexp = "F\\d{1,4}") String> flags,
                          @JsonPropertyDescription("Only for SUPPORT_NEEDED: the supervisor's label, such as S2. Empty otherwise")
                          @Pattern(regexp = "|S\\d{1,4}") String supervisor) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Insights(@JsonPropertyDescription("Most important first. Empty when nothing is worth a supervisor's time.") @Size(max = 20) List<@Valid Insight> insights) {}

    // ---- A supervisor's question ----
    // Only a masked question comes in, and only the choice of a lookup goes back. The engine runs it and never sends the result.

    public record RuleName(@NotNull @Pattern(regexp = RULE) String rule, @NotNull @Size(max = 200) String title) {}

    public record QuestionRequest(@NotBlank @Size(max = 1000) String question, @NotNull @Size(max = 3) List<@NotNull @Size(max = 1000) String> earlier,
                                  @NotNull @Size(max = 200) List<@Valid @NotNull RuleName> rules) {}

    /** Every field is always there, because a fixed answer format has no optional ones: ANY, 0 and [] mean that the question did not say. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Lookup(@JsonPropertyDescription("What to list. NOTHING when the lookups cannot answer the question") @NotNull Show show,
                         @JsonPropertyDescription("Codes of the rules it is about. Empty for all") @NotNull @Size(max = 200) List<@NotNull @Pattern(regexp = RULE) String> rules,
                         @NotNull State state, @NotNull HowSerious severity, @NotNull Boolean escalated,
                         @JsonPropertyDescription("Only flags past their deadline") @NotNull Boolean overdue,
                         @JsonPropertyDescription("How many days, counted back from daysAgo: 1 is one day. 0 when no time is named") @NotNull @PositiveOrZero Integer days,
                         @JsonPropertyDescription("The last of these days: 0 is today, 1 is yesterday") @NotNull @PositiveOrZero Integer daysAgo,
                         @JsonPropertyDescription("How many rows. 0 when the question does not say") @NotNull @PositiveOrZero Integer limit,
                         @NotNull Sort sort,
                         @JsonPropertyDescription("Still about the same worker, area or flag as before, without naming it") @NotNull Boolean same) {}

    // ---- Cases: flags that belong together ----
    // The engine groups the flags. The agent only says what may be behind a case and what to ask first. It never decides about a flag.

    /** Two or more flags of one worker, or flags of one rule in one area on one day. Without a worker, area or day. */
    public record MaskedCase(@NotNull @Pattern(regexp = "C\\d{1,3}") String ref, @NotNull CaseKind kind,
                             @NotEmpty @Size(max = 10) List<@NotNull @Pattern(regexp = RULE) String> rules, @NotNull Severity severity,
                             @NotNull @Pattern(regexp = COUNT) String flags, @NotNull Band band, @NotNull History history) {}

    public record CaseRequest(@NotEmpty @Size(max = 100) List<@Valid @NotNull RuleHistory> rules,
                              @NotEmpty @Size(max = 20) List<@Valid @NotNull MaskedCase> cases) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record CaseHint(@JsonPropertyDescription("The ref of the case, such as C2") @NotNull @Pattern(regexp = "C\\d{1,3}") String ref,
                           @JsonPropertyDescription("The most likely harmless reason. UNCLEAR when nothing points to one") @NotNull Cause cause,
                           @JsonPropertyDescription("One short, kind question to ask first, at most 20 words") @NotBlank @Size(max = 200) String ask) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record CaseHints(@NotEmpty @JsonPropertyDescription("One for every case") List<@Valid @NotNull CaseHint> cases) {}

    // ---- Errors ----

    /** One error. The message never holds request data or the model's words. */
    public record Error(String code, String message) {}

    /** Every error looks like this, as in other DIGIT services. */
    public record ErrorBody(@JsonProperty("ResponseInfo") Map<String, String> responseInfo, @JsonProperty("Errors") List<Error> errors) {
        public static ErrorBody of(String code, String message) {
            return new ErrorBody(Map.of("status", "failed"), List.of(new Error(code, message)));
        }
    }
}
