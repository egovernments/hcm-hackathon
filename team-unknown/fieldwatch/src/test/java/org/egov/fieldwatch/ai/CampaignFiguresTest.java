package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.LocalDate;
import java.util.List;
import org.egov.fieldwatch.ai.Asker.Answer;
import org.egov.fieldwatch.ai.QuestionModel.Choice;
import org.egov.fieldwatch.ai.QuestionModel.Severity;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.Sort;
import org.egov.fieldwatch.ai.QuestionModel.State;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.MadeUpDay;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** Questions about visits, refusals and stock, on made-up numbers. */
@SpringBootTest(properties = {"fieldwatch.day=2026-01-17", "fieldwatch.tenant=aa", "fieldwatch.replay-speed=0"})
class CampaignFiguresTest {
    static final Viewer DISTRICT = new Viewer("d", List.of(new Viewer.Area("d1/", 2))), FIELD = new Viewer("s1", List.of(new Viewer.Area("d1/b1/", 1)));

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        String url = EmbeddedPostgres.start().getJdbcUrl("postgres", "postgres");
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.username", () -> "postgres");
    }

    @Autowired Asker asker;
    @Autowired JdbcClient db;
    @Autowired CampaignDay day;
    @Autowired FigureCounts counts;
    @MockBean QuestionModel model;

    @BeforeEach
    void load() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, campaign_figure").update();
        MadeUpHistory.load(db);
        MadeUpDay.load(day, MadeUpHistory.newestDay());
    }

    Answer ask(Viewer viewer, String text, Show show, int days, int ago, int limit, Sort sort, boolean countOnly, boolean last) {
        return ask("visits", viewer, text, show, days, ago, limit, sort, countOnly, last);
    }

    Answer ask(String figure, String text, Show show, int limit) {
        return ask(figure, DISTRICT, text, show, 0, 0, limit, Sort.USUAL, false, false);
    }

    Answer ask(String figure, Viewer viewer, String text, Show show, int days, int ago, int limit, Sort sort, boolean countOnly, boolean last) {
        when(model.choose(any(), any(), any(), any())).thenReturn(
                new Choice(show, List.of(), State.ANY, Severity.ANY, false, false, days, ago, limit, sort, false, countOnly, figure, last));
        return asker.ask(text, List.of(), viewer);
    }

    Answer ask(Viewer viewer, String text, Show show, int limit) {
        return ask(viewer, text, show, 0, 0, limit, Sort.USUAL, false, false);
    }

    long sum(String figure, String where) {
        return db.sql("SELECT coalesce(sum(amount), 0) FROM campaign_figure WHERE figure = ? AND " + where).param(figure).query(Long.class).single();
    }

    @Test
    void howManyVisitsInTheUsersOwnAreas() {
        String mine = "campaign = 'made-up' AND area_path LIKE 'd1/%'";
        assertThat(ask(DISTRICT, "How many home visits were recorded?", Show.TOTAL, 0, 0, 0, Sort.USUAL, true, false).text())
                .isEqualTo("%,d visits recorded from 13 Jan 2026 to 17 Jan 2026, %,d with medicine given.", sum("visits", mine), sum("given", mine));
        assertThat(ask(FIELD, "Tell me about the campaign", Show.TOTAL, 0).text()).startsWith(sum("visits", "campaign = 'made-up' AND area_path LIKE 'd1/b1/%'") + " visits");
        assertThat(ask(DISTRICT, "visits yesterday", Show.TOTAL, 0, 0, 0, Sort.USUAL, true, false).text())
                .startsWith(sum("visits", "day = '2026-01-16'") + " visits recorded on 16 Jan 2026, ");
        assertThat(ask(DISTRICT, "How many visits in a5 on 14 January?", Show.TOTAL, 0, 0, 0, Sort.USUAL, true, false).text()) // an area without a flag
                .startsWith(sum("visits", "day = '2026-01-14' AND area_path = 'd1/b2/a5/'") + " visits recorded on 14 Jan 2026, ");
        assertThat(ask(DISTRICT, "visits on 2 January", Show.TOTAL, 0).text()).isEqualTo("I have no numbers for that on 2 Jan 2026."); // not read, so not zero
        assertThat(ask(new Viewer("x", List.of(new Viewer.Area("d3/", 2))), "How many visits?", Show.TOTAL, 0).text())
                .isEqualTo("I have no numbers of this campaign in your areas.");
        assertThat(ask(DISTRICT, "visits by supervisor", Show.SUPERVISORS, 0).text()).isEqualTo("I know that number only by area and day.");
    }

    @Test
    void howTheVisitsEndedAndTheStock() {
        String mine = "campaign = 'made-up' AND area_path LIKE 'd1/%'", days = " from 13 Jan 2026 to 17 Jan 2026.";
        assertThat(ask("refused", "How many families refused?", Show.TOTAL, 0).text()).isEqualTo(sum("refused", mine) + " visits where the family refused" + days);
        assertThat(ask("not_given", "Home visits without medicine", Show.TOTAL, 0).text()).isEqualTo(sum("not_given", mine) + " visits without medicine" + days);
        assertThat(ask("stock_sent", "How much stock was sent?", Show.TOTAL, 0).text())
                .isEqualTo("%,d units of stock sent to field workers" + days, sum("stock_sent", mine));
        assertThat(ask("refused", "Where do most families say no?", Show.AREAS, 1).text()).isEqualTo("d1/b2/a4/, with 30 visits where the family refused.");
        Answer areas = ask("refused", "Which areas have refusals?", Show.AREAS, 0);
        assertThat(areas.heading()).isEqualTo("Refused");
        assertThat(areas.text()).isEqualTo("4 areas with visits where the family refused" + days);
        assertThat(ask("refused", "How many families refused in a5?", Show.TOTAL, 0).text()).isEqualTo("No visits where the family refused" + days);
        assertThat(ask("refused", "Which workers had refusals?", Show.WORKERS, 0).text()).isEqualTo("I know that number only by area and day.");
        assertThat(ask("made_up_code", "How many bicycles?", Show.TOTAL, 0).text()).isEqualTo("I have no numbers for that.");
        db.sql("DELETE FROM campaign_figure WHERE figure = 'refused' AND area_path = ''").update();
        assertThat(ask("refused", "How many families refused?", Show.TOTAL, 0).text()).isEqualTo("I have no numbers for that."); // never read
    }

    /** Days before the campaign began are read too, but they are not part of it. */
    @Test
    void aQuietDayIsZeroAndDoesNotStretchTheCampaign() {
        db.sql("INSERT INTO campaign_figure VALUES ('aa', 'made-up', '2026-01-10', 'visits', '', 0)").update();
        assertThat(ask("visits", "How many visits?", Show.TOTAL, 0).text()).contains(" from 13 Jan 2026 to 17 Jan 2026");
        assertThat(ask("visits", "How many visits on 10 January?", Show.TOTAL, 0).text()).isEqualTo("No visits recorded on 10 Jan 2026.");
    }

    /** Whatever the model chose, a number is never the answer to something else. */
    @Test
    void theWordsOfTheQuestionDecide() {
        assertThat(ask("visits", "How many families refused?", Show.TOTAL, 0).heading()).isEqualTo("Refused");
        assertThat(ask("given", "How many children were absent?", Show.TOTAL, 0).heading()).isEqualTo("Absent");
        assertThat(ask("stock_sent", "How much stock was returned?", Show.TOTAL, 0).heading()).isEqualTo("Returned");
        assertThat(ask("referred", "How many kids were sent to the clinic?", Show.TOTAL, 0).heading()).isEqualTo("Referred");
        for (String text : List.of("What % of the target is done?", "What percentage refused?", "how many tablets are left", "households covered",
                "How many children refused or were absent?")) {
            assertThat(ask("visits", text, Show.TOTAL, 0).text()).as(text).isEqualTo("I have no numbers for that.");
        }
        // Only the question now counts, not the ones before it.
        ask("visits", "How many home visits were recorded?", Show.TOTAL, 0);
        assertThat(asker.ask("How many home visits were recorded?", List.of("How many families refused?"), DISTRICT).text()).contains("visits recorded");
        ask(DISTRICT, "Which area has the most?", Show.AREAS, 1);
        assertThat(asker.ask("Which area has the most?", List.of("Which areas have flags?"), DISTRICT).first()).isZero();
    }

    /** The model said flags or nothing, although the question names one of our numbers. */
    @Test
    void aMissedNumberIsStillFound() {
        for (Show chose : List.of(Show.FLAGS, Show.NOTHING)) {
            assertThat(ask("", "How many children were not at home?", chose, 0).heading()).isEqualTo("Absent");
            assertThat(ask("", "Where do most families refuse?", chose, 0).groups().get(0).name()).isEqualTo("d1/b2/a4/");
            assertThat(ask("", "Refusals for each day", chose, 0).groups()).hasSize(5);
        }
        for (String other : List.of("How many flags did the refused visits get?", "Why do families refuse?", "How many tablets are left?", "Who won the match?")) {
            assertThat(ask("", other, Show.NOTHING, 0).show()).as(other).isEqualTo(Show.NOTHING);
        }
        assertThat(ask("", "How many families refused in the next district?", Show.OUTSIDE, 0).show()).isEqualTo(Show.OUTSIDE);
    }

    /** A small model often lists when only a number is asked for. */
    @Test
    void howManyGetsANumber() {
        Answer workers = ask(DISTRICT, "How many workers are there?", Show.WORKERS, 0);
        assertThat(workers.text()).startsWith("12 workers");
        assertThat(workers.groups()).isEmpty();
        assertThat(ask("", "How many flags are open?", Show.FLAGS, 0).flags()).isEmpty();
        assertThat(ask("", "Show the open flags", Show.FLAGS, 0).flags()).isNotEmpty();
        assertThat(ask(DISTRICT, "How many visits per day?", Show.DAYS, 0).groups()).hasSize(5);
    }

    @Test
    void theCampaignBeforeThisOne() {
        assertThat(ask(DISTRICT, "And in the last campaign?", Show.TOTAL, 0, 0, 0, Sort.USUAL, true, true).text())
                .startsWith(sum("visits", "campaign = 'made-up-before'") + " visits recorded in the last campaign from 13 Jun 2025 to 15 Jun 2025, ");
        db.sql("DELETE FROM campaign_figure WHERE campaign = 'made-up-before'").update();
        assertThat(ask(DISTRICT, "And in the last campaign?", Show.TOTAL, 0, 0, 0, Sort.USUAL, true, true).text())
                .isEqualTo("I have no numbers of the last campaign in your areas.");
    }

    @Test
    void byAreaDayAndWorker() {
        Answer areas = ask(DISTRICT, "Which areas have the most visits?", Show.AREAS, 1); // more than one, although the model chose one
        assertThat(areas.total()).isEqualTo(5);
        assertThat(areas.first()).isEqualTo(3);
        assertThat(areas.groups()).isSortedAccordingTo((a, b) -> Long.compare(b.flags(), a.flags())).hasSize(5);
        assertThat(areas.toString()).doesNotContain("d2/");
        assertThat(ask(DISTRICT, "Which area has the most visits?", Show.AREAS, 1).text()).startsWith(areas.groups().get(0).name() + ", with ");
        assertThat(ask(DISTRICT, "visits by block", Show.SUBAREAS, 0).groups()).extracting(Asker.GroupRow::name).containsExactlyInAnyOrder("d1/b1/", "d1/b2/");
        assertThat(ask(DISTRICT, "visits for each day", Show.DAYS, 0).groups()).extracting(Asker.GroupRow::name).startsWith("2026-01-17", "2026-01-16").hasSize(5);
        assertThat(ask(DISTRICT, "best day", Show.DAYS, 1).text()).startsWith("17 Jan 2026, with ");
        assertThat(ask(DISTRICT, "How many workers are there?", Show.WORKERS, 0, 0, 0, Sort.USUAL, true, false).text())
                .isEqualTo("12 workers with visits where medicine was given on 17 Jan 2026.");
        assertThat(ask(FIELD, "How many workers are there?", Show.WORKERS, 0, 0, 0, Sort.USUAL, true, false).text())
                .isEqualTo("5 workers with visits where medicine was given on 17 Jan 2026.");
        assertThat(ask(DISTRICT, "How many visits did W-made-up-3 record?", Show.TOTAL, 0).text()).isEqualTo("23 visits where medicine was given on 17 Jan 2026.");
        assertThat(ask(FIELD, "How many visits did W-made-up-3 record?", Show.TOTAL, 0).text()).isEqualTo("No visits where medicine was given on 17 Jan 2026."); // not their worker
        assertThat(ask(DISTRICT, "workers yesterday", Show.WORKERS, 0).text()).isEqualTo("I have the numbers of single workers only for 17 Jan 2026.");
    }

    @Test
    void aDayIsSavedAsNumbersOnlyAndCanBeSavedAgain() {
        LocalDate date = LocalDate.parse("2026-01-17");
        String saved = "SELECT amount FROM campaign_figure WHERE campaign = '' AND area_path = 'd1/b1/a1/'";
        assertThat(counts.isSaved("", date, List.of())).isTrue();
        counts.save("", date, List.of("refused"), List.of(new FigureReader.Row("refused", "d1/b1/a1/", 5)));
        counts.save("", date, List.of("refused"), List.of(new FigureReader.Row("refused", "d1/b1/a1/", 4), new FigureReader.Row("refused", "d1/b1/a1/", 3)));
        assertThat(db.sql(saved).query(Integer.class).list()).containsExactly(7); // an area can come in two parts
        counts.save("", date, List.of("refused"), List.of());
        assertThat(db.sql(saved).query(Integer.class).list()).isEmpty();
        assertThatThrownBy(() -> counts.save("", date, List.of("refused"), List.of(new FigureReader.Row("other", "d1/", 1)))).hasMessageContaining("does not name");
        assertThat(db.sql("SELECT column_name FROM information_schema.columns WHERE table_name = 'campaign_figure'").query(String.class).list())
                .containsExactlyInAnyOrder("tenant", "campaign", "day", "figure", "area_path", "amount");
    }
}
