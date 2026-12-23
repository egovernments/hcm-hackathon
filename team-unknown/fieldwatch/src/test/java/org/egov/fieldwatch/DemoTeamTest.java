package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.stream.StreamSupport;
import org.egov.fieldwatch.auth.DemoSupervisors;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.store.DemoTeam;
import org.egov.fieldwatch.store.FindingStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** db/demo-team.sql on made-up flags: three LGAs, four health facilities each, five workers each. */
@SpringBootTest
@AutoConfigureMockMvc
class DemoTeamTest {
    private static final Instant NOW = Instant.parse("2026-01-16T18:30:00Z");
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static final String TEAM_FLAGS = """
            SELECT count(*) FROM flag f WHERE EXISTS (SELECT 1 FROM team_worker t
            WHERE starts_with(f.area_path, t.area_path) AND (f.worker_ref IS NULL OR f.worker_ref = t.worker_ref))""";
    private static EmbeddedPostgres postgres;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.demo.enabled", () -> "true");
        registry.add("fieldwatch.demo.password-hash", TestUsers::hash);
        registry.add("fieldwatch.tenant", () -> "aa");
        registry.add("fieldwatch.campaign", () -> "CMP-1");
    }

    @Autowired JdbcClient db;
    @Autowired MockMvc mvc;
    @Autowired FindingStore store;
    @Autowired DemoTeam team;
    @Autowired DemoSupervisors demo;

    @BeforeEach
    void flagsOfTheDay() {
        db.sql("TRUNCATE outbox, flag_event, flag, flag_case, flag_order, day_advice_run, assignment, team_worker CASCADE").update();
        demo.seed(List.of("d1/w1/f1/", "d2/w1/f1/", "d3/w1/f1/"), List.of());
        for (int d = 1; d <= 3; d++) {
            for (int f = 1; f <= 4; f++) {
                String area = "d" + d + "/w1/f" + f + "/";
                for (int w = 1; w <= 5; w++) {
                    String worker = "W-" + d + f + w;
                    store.save(finding("R-RATE-01", worker, area), NOW);
                    // The third LGA, the fourth health facility and the fifth worker have one kind of flag only, so they are not chosen.
                    if (d < 3 && f < 4 && w < 5) store.save(finding("R-HOURS-01", worker, area), NOW);
                }
                store.save(finding("R-SKIP-01", null, area), NOW);
            }
        }
    }

    private Finding finding(String rule, String worker, String area) {
        return new Finding(Rule.builder().id(rule).version(version(rule)).severity("high").enabled(true).build(), "CMP-1", worker, area, DAY,
                BigDecimal.TEN, BigDecimal.ONE, NOW, Map.of());
    }

    private int version(String rule) {
        return db.sql("SELECT coalesce(max(version), 1) FROM rule_version WHERE rule_id = ?").param(rule).query(Integer.class).single();
    }

    private void setUp() throws IOException {
        String script = new ClassPathResource("db/demo-team.sql").getContentAsString(StandardCharsets.UTF_8);
        try (var connection = postgres.getPostgresDatabase().getConnection(); var statement = connection.createStatement()) {
            statement.execute(script);
        } catch (SQLException e) {
            throw new IllegalStateException(e.getMessage(), e);
        }
    }

    private long count(String sql) {
        return db.sql(sql).query(Long.class).single();
    }

    @Test
    void makesOneTeamFromTheCountryToTheDistributors() throws IOException {
        setUp();
        assertThat(db.sql("SELECT user_id || ' ' || area_path || ' ' || level FROM assignment ORDER BY level DESC, user_id, area_path").query(String.class).list())
                .containsExactly("national_1 d1/ 4", "national_1 d2/ 4", "provincial_1 d1/ 3", "provincial_1 d2/ 3", "district_1 d1/ 2", "district_2 d2/ 2",
                        "facility_1 d1/w1/f1/ 1", "facility_2 d1/w1/f2/ 1", "facility_3 d1/w1/f3/ 1", "facility_4 d2/w1/f1/ 1", "facility_5 d2/w1/f2/ 1",
                        "facility_6 d2/w1/f3/ 1", "tester d1/w1/f1/ 1");
        assertThat(db.sql("SELECT count(*) FROM team_worker GROUP BY area_path").query(Long.class).list()).hasSize(6).containsOnly(4L);
        assertThat(count("SELECT count(DISTINCT user_id) FROM team_worker WHERE user_id ~ '^distributor_[0-9]{2}$'")).isEqualTo(24);
    }

    @Test
    void keepsOnlyTheFlagsAboutTheTeam() throws IOException {
        db.sql("INSERT INTO day_advice_run (tenant, campaign, for_day, created_at) VALUES ('aa', 'CMP-1', '2026-01-15', now())").update();
        setUp();
        assertThat(count("SELECT count(*) FROM day_advice_run")).isZero();
        // Two flags for each of the 24 distributors, and one for each of the six health facilities.
        assertThat(count("SELECT count(*) FROM flag")).isEqualTo(54).isEqualTo(count(TEAM_FLAGS));
        assertThat(count("SELECT count(*) FROM flag_event")).isEqualTo(54);
        assertThatThrownBy(() -> db.sql("DELETE FROM flag_event").update()).hasMessageContaining("insert only");
    }

    @Test
    void supervisorsSeeAndAskByTheNameOfTheirDistributors() throws Exception {
        assertThat(search("tester", "/flag/v1/_search?limit=50&offset=0", "'Flag':{}").findValues("workerName")).isEmpty();
        setUp();
        JsonNode flags = search("facility_2", "/flag/v1/_search?limit=50&offset=0", "'Flag':{}").path("Flags");
        assertThat(flags.findValuesAsText("workerName")).hasSize(8).containsOnly("distributor_05", "distributor_06", "distributor_07", "distributor_08");
        JsonNode one = StreamSupport.stream(flags.spliterator(), false).filter(f -> f.path("workerName").asText().equals("distributor_06")).findFirst().orElseThrow();
        assertThat(one.path("workerRef").asText()).isEqualTo("W-122"); // the key stays
        assertThat(search("facility_2", "/flag/v1/_search?limit=50&offset=0", "'Flag':{'id':[" + one.path("id") + "]}").findValuesAsText("workerName"))
                .containsOnly("distributor_06");
        assertThat(search("facility_2", "/case/v1/_search?limit=50&offset=0", "'Case':{}").findValuesAsText("workerName")).contains("distributor_05");

        JsonNode answer = search("facility_2", "/question/v1/_answer", "'Question':{'readyMade':'WORKER:distributor_06'}").path("Answer");
        assertThat(answer.path("flags").findValuesAsText("workerName")).hasSize(2).containsOnly("distributor_06");
        // Somebody else's distributor stays out of reach, by name too.
        assertThat(search("facility_2", "/question/v1/_answer", "'Question':{'readyMade':'WORKER:distributor_01'}").path("Answer").path("total").asInt()).isZero();
    }

    private JsonNode search(String user, String path, String body) throws Exception {
        return DigitCalls.body(DigitCalls.call(mvc, user, "aa", path, body).andExpect(status().isOk()));
    }

    @Test
    void theEngineRaisesNoFlagAboutAnybodyElse() throws IOException {
        List<Finding> found = List.of(finding("R-1", "W-111", "d1/w1/f1/"), finding("R-1", "W-115", "d1/w1/f1/"), finding("R-1", "W-111", "d1/w1/f2/"),
                finding("R-1", null, "d1/w1/f1/"), finding("R-1", null, "d3/w1/f1/"));
        assertThat(team.only(found)).isEqualTo(found);
        setUp();
        assertThat(team.only(found)).containsExactly(found.get(0), found.get(3));
        demo.seed(List.of("d1/w1/f1/", "d9/w1/f1/"), List.of());
        assertThat(count("SELECT count(*) FROM assignment")).isEqualTo(13);
    }

    @Test
    void changesNothingWhenThereIsATeamOrAReview() throws IOException {
        setUp();
        assertThatThrownBy(this::setUp).hasMessageContaining("a demo team already");
        db.sql("TRUNCATE team_worker").update();
        db.sql("INSERT INTO flag_event (flag_id, actor, action, at) SELECT min(id), 'facility_1', 'ASSIGN', now() FROM flag").update();
        assertThatThrownBy(this::setUp).hasMessageContaining("has worked on a flag");
        assertThat(count("SELECT count(*) FROM flag")).isEqualTo(54);
    }

    @Test
    void changesNothingWhenTheFlagsAreNotThereYet() {
        db.sql("TRUNCATE outbox, flag_event, flag CASCADE").update();
        long before = count("SELECT count(*) FROM assignment");
        assertThatThrownBy(this::setUp).hasMessageContaining("Is the engine ready?");
        assertThat(count("SELECT count(*) FROM assignment")).isEqualTo(before);
    }
}
