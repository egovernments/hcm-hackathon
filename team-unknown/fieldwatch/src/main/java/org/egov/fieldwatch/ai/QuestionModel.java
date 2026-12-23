package org.egov.fieldwatch.ai;

import java.util.List;
import java.util.Set;

/**
 * Turns a question into a choice from a fixed list of lookups. This is all an AI can do here: it gets no flag, no database and no way to
 * call the engine, and the result of the lookup is never sent to it.
 */
public interface QuestionModel {
    /** What to list. noun is one row of it, and by says how the flags are put together. */
    enum Show {
        FLAGS("flag", null), WORKERS("worker", "By worker"), AREAS("area", "By area"), PROBLEMS("problem", "By problem"),
        DISMISSAL_REASONS("reason", "By reason for dismissing"), NOTHING(null, null);

        final String noun;
        final String by;

        Show(String noun, String by) {
            this.noun = noun;
            this.by = by;
        }
    }

    /** Which flags, in plain words and as the status of a flag. No status means any. */
    enum State {
        ANY("All flags"), OPEN("Open flags", "NEW", "IN_REVIEW", "VALIDATED", "ACTION"), NOT_STARTED("Flags nobody has started", "NEW"),
        IN_REVIEW("Flags in review", "IN_REVIEW"), CONFIRMED("Confirmed flags", "VALIDATED", "ACTION", "CLOSED"),
        CLOSED("Closed flags", "CLOSED"), DISMISSED("Dismissed flags", "DISMISSED");

        final String label;
        final Set<String> statuses;

        State(String label, String... statuses) {
            this.label = label;
            this.statuses = Set.of(statuses);
        }
    }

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
