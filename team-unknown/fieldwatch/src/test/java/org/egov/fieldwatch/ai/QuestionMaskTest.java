package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** What a model may read of a question. All codes and names are made up. */
class QuestionMaskTest {
    private static final List<String> NAMES = List.of("distributor_05", "distributor_06");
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
        "What did Distributor_05 and distributor_07 do? | What did {WORKER} and {HIDDEN} do?",
        "flags on 12 June | flags on {DATE}",
        "Flags since June 3rd in d1 | Flags {DATE} in {AREA}",
        "from 12 to 14 Jan. please | {DATE}. please",
        "Has April got flags? Or May? | Has {HIDDEN} got flags? Or {HIDDEN}?",
        "flags on 31 June | flags on {HIDDEN}",
        "आज कितने फ्लैग खुले हैं? | आज कितने फ्लैग खुले हैं?",
    })
    void ourDataIsTakenOut(String question, String read) {
        assertThat(new QuestionMask(PLACES, NAMES, TITLES).mask(question).text()).isEqualTo(read);
    }

    @ParameterizedTest
    @CsvSource({
        "flags on 12 June, 2026-06-12, 2026-06-12", "since 12 June, 2026-06-12, 2026-06-17", "until June 14, 1970-01-01, 2026-06-14",
        "12 to 14 June, 2026-06-12, 2026-06-14", "from 12 June to 14th of june, 2026-06-12, 2026-06-14", "on 30 Dec, 2025-12-30, 2025-12-30",
    })
    void daysAreReadByTheEngine(String question, LocalDate from, LocalDate to) {
        AskedDays.Period period = AskedDays.period(new QuestionMask(PLACES, NAMES, TITLES).mask(question).days(), LocalDate.parse("2026-06-17"));
        assertThat(period).isEqualTo(new AskedDays.Period(from, to));
    }

    @Test
    void aCodeThatIsNotTheirsIsRecognised() {
        String question = "flags in d1/b9/ and x7 of Asha, on 31 June, call 9876543210 or a1@example.org";
        assertThat(new QuestionMask(PLACES, NAMES, TITLES).mask(question).unknownCodes()).containsExactly("d1/b9/", "x7");
    }

    @Test
    void theEngineKeepsWhatWasTakenOut() {
        QuestionMask.Masked m = new QuestionMask(PLACES, NAMES, TITLES).mask("Is flag 12 of W-1A2B in Green Hill like Ramesh said?");
        assertThat(m.flags()).containsExactly(12L);
        assertThat(m.workers()).containsExactly("W-1A2B");
        assertThat(m.areas()).containsExactly("Green Hill");
        assertThat(m.hidden()).containsExactly("Ramesh");
        assertThat(new QuestionMask(List.of(), List.of(), TITLES).mask("flags in d1").text()).isEqualTo("flags in {HIDDEN}");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {"flags from yesterday | 1 | 1", "flags since yesterday | 2 | 0", "Yesterday's flags | 1 | 1",
        "today and yesterday | 2 | 0", "is it better than yesterday? | 2 | 0",
        "Night visits last week | 7 | 7", "last week and this week | 14 | 0", "This week | 7 | 0", "the past 3 days | 3 | 0", "until yesterday | 0 | 0",
        "What should I do today? | 0 | 0", "and the open ones? | 0 | 0"})
    void plainWordsForDaysAreRead(String question, int days, int ago) {
        assertThat(AskedDays.back(question).orElse(new AskedDays.Back(0, 0))).isEqualTo(new AskedDays.Back(days, ago));
    }
}
