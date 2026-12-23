package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** What a model may read of a question. All codes and names are made up. */
class QuestionMaskTest {
    private static final List<String> PLACES = List.of("d1", "b1", "a1", "Green Hill", "NORTH_WARD", "7");
    private static final List<String> TITLES = List.of("Home visits recorded at night");

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
        "Which workers have the most open flags? | Which workers have the most open flags?",
        "Top 5 areas in the last 7 days | Top 5 areas in the last 7 days",
        "Why is W-1A2B3C4D5E flagged? | Why is {WORKER} flagged?",
        "compare w-1a2b3c4d5e's flags and W-FFFF000011 | compare {WORKER}'s flags and {WORKER}",
        "What about flag 12 and #1024? | What about {FLAG} and {FLAG}?",
        "Stock flags in d1/b1/ this week | Stock flags in {AREA} this week",
        "stock flags in green hill or north_ward | stock flags in {AREA} or {AREA}",
        "Night visits (new) in d1 (open) | Night visits (new) in {AREA} (open)",
        "flags in d1/b9/ and d1/b1/zz | flags in {HIDDEN} and {HIDDEN}",
        "Has Asha Verma got flags? | Has {HIDDEN} {HIDDEN} got flags?",
        "Only the open ones. What's new? Quels agents ? | Only the open ones. What's new? Quels agents ?",
        "Close Asha's flags | Close {HIDDEN} flags",
        "Call 9876543210 or a.b@example.org | {HIDDEN} {HIDDEN} or {HIDDEN}",
        "worker HH-2026-001 and/or SPAQ1 | worker {HIDDEN} and/or {HIDDEN}",
        "आज कितने फ्लैग खुले हैं? | आज कितने फ्लैग खुले हैं?",
    })
    void ourDataIsTakenOut(String question, String read) {
        assertThat(new QuestionMask(PLACES, TITLES).mask(question).text()).isEqualTo(read);
    }

    @Test
    void theEngineKeepsWhatWasTakenOut() {
        QuestionMask.Masked m = new QuestionMask(PLACES, TITLES).mask("Is flag 12 of W-1A2B in Green Hill like Ramesh said?");
        assertThat(m.flags()).containsExactly(12L);
        assertThat(m.workers()).containsExactly("W-1A2B");
        assertThat(m.areas()).containsExactly("Green Hill");
        assertThat(m.hidden()).containsExactly("Ramesh");
        assertThat(new QuestionMask(List.of(), TITLES).mask("flags in d1").text()).isEqualTo("flags in {HIDDEN}");
    }
}
