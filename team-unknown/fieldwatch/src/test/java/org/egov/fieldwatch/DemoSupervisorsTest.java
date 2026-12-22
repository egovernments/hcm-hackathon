package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.util.List;
import org.egov.fieldwatch.auth.DemoSupervisors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class DemoSupervisorsTest {
    // Made-up areas. d1/b1/ has the most deliveries, so the tester gets it.
    private static final List<String> DAY = List.of("d1/b1/a1/", "d1/b1/a1/", "d1/b1/a2/", "d1/b2/a3/", "d2/b3/a4/", "d2/b3/a4/");
    private static EmbeddedPostgres postgres;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", () -> "admin:" + TestUsers.hash());
        registry.add("fieldwatch.demo.enabled", () -> "true");
        registry.add("fieldwatch.demo.password-hash", TestUsers::hash);
        registry.add("fieldwatch.demo.mail-to", () -> "inbox@example.org");
    }

    @Autowired MockMvc mvc;
    @Autowired DemoSupervisors demo;
    @Autowired JdbcClient db;

    @BeforeEach
    void emptyTable() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment").update();
    }

    List<String> rows() {
        return db.sql("SELECT user_id || ' ' || area_path || ' ' || level FROM assignment ORDER BY level, user_id, area_path")
                .query(String.class).list();
    }

    @Test
    void makesOneSupervisorPerBlockAndDistrict() {
        demo.seed(DAY, List.of());
        assertThat(rows()).containsExactly(
                "fs-001 d1/b1/ 1", "fs-002 d1/b2/ 1", "fs-003 d2/b3/ 1", "tester d1/b1/ 1",
                "ds-01 d1/ 2", "ds-02 d2/ 2",
                "cm d1/ 3", "cm d2/ 3");
        assertThat(db.sql("SELECT DISTINCT email FROM assignment").query(String.class).list()).containsExactly("inbox@example.org");
    }

    @Test
    void aFlagAreaFindsOnePersonAtEachLevel() {
        demo.seed(DAY, List.of());
        List<String> people = db.sql("""
                SELECT level || ' ' || user_id FROM assignment WHERE starts_with('d1/b2/a3/', area_path) ORDER BY level""")
                .query(String.class).list();
        assertThat(people).containsExactly("1 fs-002", "2 ds-01", "3 cm");
    }

    @Test
    void startingTwiceAddsNothing() {
        demo.seed(DAY, List.of());
        List<String> first = rows();
        demo.seed(DAY, DAY);
        assertThat(rows()).isEqualTo(first);
    }

    /** A coverage flag is about an area nobody visited, so its block may have no delivery at all. */
    @Test
    void aBlockWithoutADeliveryGetsASupervisorToo() {
        demo.seed(DAY, List.of("d1/b0/a7/", "d3/b9/a9/", "d4//", "/b5/a5/"));
        assertThat(rows()).contains("fs-001 d1/b0/ 1", "fs-005 d3/b9/ 1", "ds-03 d3/ 2", "cm d3/ 3", "tester d1/b1/ 1").hasSize(12);
    }

    @Test
    void aLaterStartAddsWhatIsMissingAndKeepsEveryNumber() {
        demo.seed(DAY, List.of());
        List<String> first = rows();
        demo.seed(DAY, List.of("d0/b0/a0/"));
        assertThat(rows()).containsAll(first).contains("fs-004 d0/b0/ 1", "ds-03 d0/ 2", "cm d0/ 3").hasSize(first.size() + 3);
    }

    @Test
    void theAssignmentsOfARealCampaignAreLeftAlone() {
        db.sql("INSERT INTO assignment (user_id, area_path, level, email) VALUES ('a.person', 'd1/', 2, 'x@example.invalid')").update();
        demo.seed(DAY, DAY);
        assertThat(rows()).containsExactly("a.person d1/ 2");
    }

    @Test
    void demoUsersSignInWithTheDemoPasswordAndSeeOnlyTheirAreas() throws Exception {
        demo.seed(DAY, List.of());
        String tester = TestUsers.signIn(mvc, "tester");
        mvc.perform(get("/api/me").header("Authorization", "Bearer " + tester))
                .andExpect(jsonPath("$.user_id").value("tester")).andExpect(jsonPath("$.areas[0]").value("d1/b1/"))
                .andExpect(jsonPath("$.areas.length()").value(1))
                .andExpect(jsonPath("$.assignments[0].level").value(1)).andExpect(jsonPath("$.assignments[0].role").value("FIELD_SUPERVISOR"));
        mvc.perform(get("/api/me").header("Authorization", "Bearer " + TestUsers.signIn(mvc, "ds-01")))
                .andExpect(jsonPath("$.assignments[0].role").value("DISTRICT_SUPERVISOR"));
        mvc.perform(post("/api/login").contentType("application/json").content(TestUsers.body("cm", TestUsers.PASSWORD)))
                .andExpect(jsonPath("$.assignments.length()").value(2)).andExpect(jsonPath("$.assignments[0].role").value("CAMPAIGN_MANAGER"));
        TestUsers.signIn(mvc, "admin"); // a configured user still works
        // A user id with no assignment row is refused, even with the demo password.
        mvc.perform(post("/api/login").contentType("application/json").content(TestUsers.body("fs-999", TestUsers.PASSWORD)))
                .andExpect(status().isUnauthorized());
    }
}
