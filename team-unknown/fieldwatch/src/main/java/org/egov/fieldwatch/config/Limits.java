package org.egov.fieldwatch.config;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Every number the engine's code uses to decide something, from fieldwatch.limits in application.properties. Each one can be set
 * from the environment, and its default is written there only. Static helpers, such as the masking for the AI, read them through
 * {@link #current()}, which the engine sets once when it starts.
 */
@ConfigurationProperties("fieldwatch.limits")
public record Limits(Ai ai, Advice advice, Checks checks, Cases cases, Escalation escalation) {
    /** The smallest group the AI may see. Raising it hides more; it may never go below this. */
    public static final int PRIVACY_FLOOR = 5;

    private static volatile Limits current;

    public Limits {
        if (ai == null || advice == null || checks == null || cases == null || escalation == null) {
            throw new IllegalArgumentException("fieldwatch.limits is incomplete: ai, advice, checks, cases and escalation are all needed");
        }
    }

    /** The limits the engine started with. Code that runs without the engine reads them from application.properties. */
    public static Limits current() {
        Limits limits = current;
        if (limits == null) {
            limits = LimitsLoader.fromApplicationProperties();
            current = limits;
        }
        return limits;
    }

    /** Called once at start by {@link LimitsLoader}. */
    public static void use(Limits limits) {
        current = limits;
    }

    /**
     * The AI layer.
     *
     * @param smallestCount       a group of fewer workers, flags or decisions is never shown to the AI as a number
     * @param historyEnough       decided flags needed before a rule's history counts as more than "little"
     * @param oftenPct            share of decided flags that makes a history "often confirmed" or "often dismissed"
     * @param manyNearby          flags of the same rule nearby that count as "many"
     * @param lookupSample        flag ids kept per group when a question is answered
     * @param standardMinFlags    flags needed for a standard insight about a group
     * @param standardMaxPerKind  standard insights of one kind
     * @param firstLook           wait before the first advice and flag order after the start
     * @param earlierInsights     earlier insights given to the AI, so it does not repeat them
     * @param insightMinFlags     flags needed before an insight may speak about one supervisor
     * @param insightMaxText      longest text of an insight
     * @param longestWait         a failed call that asked to wait longer than this is not retried
     * @param askRows             rows of an answer when the question does not say
     * @param askFirstRows        rows of those shown at first. The others wait for a click
     * @param askMaxRows          most rows of an answer
     * @param askMaxDays          most days a question may look back
     * @param readyMadeNext       ready-made questions offered after an answer
     * @param learningMaxReason   longest reason of a learned rule
     * @param learningMinGap      a new limit is offered only where values jump by at least this factor
     * @param learningMaxUnusualPct  share of the highest values searched for such a jump
     * @param orderLinesPerCall   flags in one flag order call
     * @param roundWorkersTo      a number of workers the AI sees is rounded to this
     * @param roundWorkerDaysTo   a number of worker days the AI sees is rounded to this
     * @param districtLevel       lowest level that sees insights and may ask for new ones
     * @param decideFromLevel     lowest level that may run the end-of-campaign analysis and decide on learned rules
     * @param agentMinToken       shortest token the engine accepts for calls to the AI agent
     */
    public record Ai(int smallestCount, int historyEnough, int oftenPct, int manyNearby, int lookupSample, int standardMinFlags,
                     int standardMaxPerKind, Duration firstLook, int earlierInsights, int insightMinFlags, int insightMaxText,
                     Duration longestWait, int askRows, int askFirstRows, int askMaxRows, int askMaxDays, int readyMadeNext, int learningMaxReason,
                     double learningMinGap, int learningMaxUnusualPct, int orderLinesPerCall, int roundWorkersTo, int roundWorkerDaysTo,
                     int districtLevel, int decideFromLevel, int agentMinToken) {
        public Ai {
            if (smallestCount < PRIVACY_FLOOR) {
                throw new IllegalArgumentException("fieldwatch.limits.ai.smallest-count may be raised, but never below " + PRIVACY_FLOOR);
            }
        }

        /** Rounded as the AI may see it, never below the smallest count. */
        public int roundedWorkers(int workers) {
            return Math.max(smallestCount, (workers + roundWorkersTo / 2) / roundWorkersTo * roundWorkersTo);
        }

        public int roundedWorkerDays(int workerDays) {
            return (workerDays + roundWorkerDaysTo / 2) / roundWorkerDaysTo * roundWorkerDaysTo;
        }

        /** A count the AI may see: a number, or "under" the smallest count. */
        public Object masked(Integer n) {
            return n != null && n > 0 && n < smallestCount ? "under " + smallestCount : n;
        }
    }

    /**
     * The day's advice.
     *
     * @param lookBackDays      days before the campaign day searched for the last worked day
     * @param areasPerCall      areas in one advice call
     * @param perArea           pieces of advice per area
     * @param maxTitle          longest title of a piece of advice
     * @param maxMessage        longest message of a piece of advice
     * @param maxStep           longest next step of a piece of advice
     * @param levels            supervisor levels whose areas get advice, such as 1 for health facilities and 2 for districts
     * @param standsOutPct      an area's typical value this much above the usual stands out
     * @param minWorkersAbove   workers above the usual high needed before they stand out
     * @param workersAbovePct   share of the area's workers above the usual high that stands out
     * @param patternWeight     added to a pattern's share of workers above, to rank the advice
     * @param highWeight        rank of an area with high flags
     * @param mediumWeight      rank of an area with medium flags
     * @param lowWeight         rank of an area with low flags
     * @param maxFlagsWeight    most that the number of flags adds to the rank
     */
    public record Advice(int lookBackDays, int areasPerCall, int perArea, int maxTitle, int maxMessage, int maxStep, List<Integer> levels,
                         int standsOutPct, int minWorkersAbove, int workersAbovePct, int patternWeight, int highWeight, int mediumWeight,
                         int lowWeight, int maxFlagsWeight) {
        public Advice {
            levels = levels == null ? List.of() : List.copyOf(levels);
        }

        /** Whether a typical value is the stands-out share above the usual one. */
        public boolean wellAbove(int typical, int usual) {
            return typical > usual && typical * 100L >= usual * (100L + standsOutPct);
        }
    }

    /**
     * The checks.
     *
     * @param peersEnough    workers in a block needed before a worker is compared with the block
     * @param ruleMaxTitle   longest title of a rule
     * @param ruleMaxText    longest explanation or innocent reason of a rule
     * @param signalDaysKept campaign days a configured signal keeps in memory
     * @param childMaxCodes  result codes shown on a repeated-dose flag
     */
    public record Checks(int peersEnough, int ruleMaxTitle, int ruleMaxText, int signalDaysKept, int childMaxCodes) {}

    /**
     * Cases, the groups of flags a supervisor decides together.
     *
     * @param sample   flags a supervisor is shown to check before deciding a large case
     * @param maxFlags most flags in one decision
     * @param farAbove a high flag this many times above its limit is for now
     */
    public record Cases(int sample, int maxFlags, double farAbove) {}

    /**
     * How far a late flag can go up.
     *
     * @param highMaxLevel   highest level a high flag waiting for review reaches
     * @param mediumMaxLevel highest level a medium flag waiting for review reaches
     * @param lowMaxLevel    highest level a low flag waiting for review reaches
     * @param closeMaxLevel  highest level a flag not closed in time reaches. Low flags are never raised for this
     */
    public record Escalation(int highMaxLevel, int mediumMaxLevel, int lowMaxLevel, int closeMaxLevel) {}
}
