package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.LocalDate;
import java.util.List;
import org.egov.fieldwatch.ai.Asker.Answer;
import org.egov.fieldwatch.ai.QuestionModel.About;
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

/** Questions about visits, on made-up numbers. */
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
    @Autowired VisitCounts counts;
    @MockBean QuestionModel model;

    @BeforeEach
    void load() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, visit_count").update();
        MadeUpHistory.load(db);
        MadeUpDay.load(day, MadeUpHistory.newestDay());
    }

    Answer ask(Viewer viewer, String text, Show show, int days, int ago, int limit, Sort sort, boolean countOnly, boolean last) {
        when(model.choose(any(), any(), any())).thenReturn(
                new Choice(show, List.of(), State.ANY, Severity.ANY, false, false, days, ago, limit, sort, false, countOnly, About.VISITS, last));
        return asker.ask(text, List.of(), viewer);
    }

    Answer ask(Viewer viewer, String text, Show show, int limit) {
        return ask(viewer, text, show, 0, 0, limit, Sort.USUAL, false, false);
    }

    long visits(String where) {
        return db.sql("SELECT sum(visits) FROM visit_count WHERE " + where).query(Long.class).single();
    }

    @Test
    void howManyVisitsInTheUsersOwnAreas() {
        assertThat(ask(DISTRICT, "How many home visits were recorded?", Show.TOTAL, 0, 0, 0, Sort.USUAL, true, false).text())
                .isEqualTo("%,d visits recorded, 13 Jan 2026 to 17 Jan 2026.", visits("campaign = 'made-up' AND area_path LIKE 'd1/%'"));
        assertThat(ask(FIELD, "Tell me about the campaign", Show.TOTAL, 0).text())
                .isEqualTo(visits("campaign = 'made-up' AND area_path LIKE 'd1/b1/%'") + " visits recorded in 2 areas, 13 Jan 2026 to 17 Jan 2026.");
        assertThat(ask(DISTRICT, "visits yesterday", Show.TOTAL, 0, 0, 0, Sort.USUAL, true, false).text())
                .isEqualTo(visits("day = '2026-01-16'") + " visits recorded on 16 Jan 2026.");
        assertThat(ask(DISTRICT, "How many visits in a5 on 14 January?", Show.TOTAL, 0, 0, 0, Sort.USUAL, true, false).text()) // an area without a flag
                .isEqualTo(visits("day = '2026-01-14' AND area_path = 'd1/b2/a5/'") + " visits recorded on 14 Jan 2026.");
        assertThat(ask(DISTRICT, "visits on 2 January", Show.TOTAL, 0).text()).isEqualTo("No visits recorded on 2 Jan 2026.");
        assertThat(ask(new Viewer("x", List.of(new Viewer.Area("d3/", 2))), "How many visits?", Show.TOTAL, 0).text())
                .isEqualTo("I have no visit records of this campaign in your areas.");
        assertThat(ask(DISTRICT, "visits by supervisor", Show.SUPERVISORS, 0).text()).isEqualTo("I know the visits only by area, day and worker.");
    }

    /** Whatever the model chose, a count of visits is never the answer to these. */
    @Test
    void whatWeDoNotCountIsNotAnsweredWithVisits() {
        for (String text : List.of("How many families refused?", "How many children were absent?", "What % of the target is done?",
                "how many tablets are left", "households covered")) {
            assertThat(ask(DISTRICT, text, Show.TOTAL, 0).text()).as(text).startsWith("I have no numbers for that.");
        }
        // Only the question now counts, not the ones before it.
        ask(DISTRICT, "How many families refused?", Show.TOTAL, 0);
        assertThat(asker.ask("How many home visits were recorded?", List.of("How many families refused?"), DISTRICT).text()).contains("visits recorded");
        ask(DISTRICT, "Which area has the most?", Show.AREAS, 1);
        assertThat(asker.ask("Which area has the most?", List.of("Which areas have flags?"), DISTRICT).first()).isZero();
    }

    @Test
    void theCampaignBeforeThisOne() {
        assertThat(ask(DISTRICT, "And in the last campaign?", Show.TOTAL, 0, 0, 0, Sort.USUAL, true, true).text())
                .isEqualTo(visits("campaign = 'made-up-before'") + " visits recorded in the last campaign, 13 Jun 2025 to 15 Jun 2025.");
        db.sql("DELETE FROM visit_count WHERE campaign = 'made-up-before'").update();
        assertThat(ask(DISTRICT, "And in the last campaign?", Show.TOTAL, 0, 0, 0, Sort.USUAL, true, true).text())
                .isEqualTo("I have no visit records of the last campaign in your areas.");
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
        assertThat(ask(DISTRICT, "How many workers are there?", Show.WORKERS, 0, 0, 0, Sort.USUAL, true, false).text()).isEqualTo("12 workers with visits on 17 Jan 2026.");
        assertThat(ask(FIELD, "How many workers are there?", Show.WORKERS, 0, 0, 0, Sort.USUAL, true, false).text()).isEqualTo("5 workers with visits on 17 Jan 2026.");
        assertThat(ask(DISTRICT, "How many visits did W-made-up-3 record?", Show.TOTAL, 0).text()).isEqualTo("23 visits recorded on 17 Jan 2026.");
        assertThat(ask(FIELD, "How many visits did W-made-up-3 record?", Show.TOTAL, 0).text()).isEqualTo("No visits recorded on 17 Jan 2026."); // not their worker
        assertThat(ask(DISTRICT, "workers yesterday", Show.WORKERS, 0).text()).isEqualTo("I have the visits of single workers only for 17 Jan 2026.");
    }

    @Test
    void aDayIsSavedAsNumbersOnlyAndCanBeSavedAgain() {
        LocalDate date = LocalDate.parse("2026-01-17");
        counts.save(date, MadeUpHistory.newestDay().subList(0, 5));
        counts.save(date, MadeUpHistory.newestDay().subList(0, 7));
        assertThat(db.sql("SELECT visits FROM visit_count WHERE campaign = ''").query(Integer.class).single()).isEqualTo(7);
        assertThat(db.sql("SELECT column_name FROM information_schema.columns WHERE table_name = 'visit_count'").query(String.class).list())
                .containsExactlyInAnyOrder("tenant", "campaign", "day", "area_path", "visits");
    }
}
