package org.egov.fieldwatch.ai;

import java.util.List;
import org.egov.fieldwatch.ai.QuestionModel.Choice;
import org.egov.fieldwatch.ai.QuestionModel.Severity;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.State;

/** The questions that are always offered, each with its lookup. They need no AI. The dashboard sends the name back as the id. */
enum ReadyMade {
    FIRST("What should I check first?", Show.FLAGS, State.OPEN),
    WORKERS("Which workers have the most open flags?", Show.WORKERS, State.OPEN),
    AREAS("Which areas have the most open flags?", Show.AREAS, State.OPEN),
    PROBLEMS("Which problems come up most?", Show.PROBLEMS, State.ANY),
    REASONS("Why are flags dismissed?", Show.DISMISSAL_REASONS, State.DISMISSED);

    final String text;
    final Choice choice;

    ReadyMade(String text, Show show, State state) {
        this.text = text;
        this.choice = new Choice(show, List.of(), state, Severity.ANY, false, 0, 0, false);
    }
}
