package org.egov.fieldwatch.ai;

import java.util.List;

/**
 * Turns a question into a choice from a fixed list of lookups. This is all an AI can do here: it gets no flag, no database and no way to
 * call the engine, and the result of the lookup is never sent to it.
 */
public interface QuestionModel {
    enum Show { FLAGS, WORKERS, AREAS, PROBLEMS, DISMISSAL_REASONS, NOTHING }

    enum State { ANY, OPEN, NOT_STARTED, IN_REVIEW, CONFIRMED, CLOSED, DISMISSED }

    enum Severity { ANY, HIGH, MEDIUM, LOW }

    /** A rule by its code and title, so a rule that was added by configuration can be asked about too. */
    record RuleName(String rule, String title) {}

    /**
     * ANY, 0 and an empty list mean that the question did not say.
     *
     * @param days only the newest days: 1 is today
     * @param same the question is still about the same worker, area or flag as an earlier one, without naming it
     */
    record Choice(Show show, List<String> rules, State state, Severity severity, boolean escalated, int days, int limit, boolean same) {}

    boolean isOn();

    /**
     * @param question already masked, see {@link QuestionMask}
     * @param earlier  the questions before it, oldest first, masked too
     * @throws InsightModel.Unavailable when there is no usable answer
     */
    Choice choose(String question, List<String> earlier, List<RuleName> rules);
}
