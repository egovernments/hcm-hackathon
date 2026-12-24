package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import org.egov.fieldwatch.alerts.AlertSender;
import org.egov.fieldwatch.alerts.EmailChannel;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.config.SummaryProperties;
import org.egov.fieldwatch.store.FindingStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** With the settings as they are: only field supervisors get an email, and only about high flags. All flags and people are made up. */
@SpringBootTest(properties = "fieldwatch.alerts.dashboard-url=https://watch.example.org/")
class HighFlagMailTest {
    private static final Instant RAISED = Instant.parse("2026-01-15T05:30:00Z");

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
    }

    @Autowired FindingStore store;
    @Autowired AlertSender sender;
    @Autowired RuleBook rules;
    @Autowired SummaryProperties summary;
    @Autowired JdbcClient db;
    @MockBean EmailChannel email;

    @BeforeEach
    void people() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment").update();
        db.sql("INSERT INTO assignment VALUES ('s','d1/b1/',1,'s@example.org'), ('other','d1/b2/',1,'other@example.org'),"
                + " ('d','d1/',2,'d@example.org'), ('m','d1/',3,'m@example.org')").update();
        when(email.isReady()).thenReturn(true);
    }

    private Rule rule(String severity) {
        return rules.rules().stream().filter(r -> r.severity().equals(severity)).findFirst().orElseThrow();
    }

    private void raise(Rule rule, String worker) {
        store.save(new Finding(rule, "c1", worker, "d1/b1/a1/", LocalDate.of(2026, 1, 15), BigDecimal.valueOf(27), BigDecimal.valueOf(20), RAISED, Map.of()), RAISED);
    }

    private int sendAt(int second) {
        store.escalate(RAISED.plusSeconds(second));
        return sender.send(RAISED.plusSeconds(second), RAISED.plusSeconds(second));
    }

    @Test
    void theFieldSupervisorGetsOneShortEmailWithTheLinks() {
        raise(rule("high"), "W-1");
        raise(rule("high"), "W-2");
        raise(rule("medium"), "W-3");
        raise(rule("low"), "W-4");
        assertThat(sendAt(0)).isEqualTo(1);
        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(email).sendHtml(eq("s@example.org"), eq("FieldWatch - 2 high priority flags to check"), body.capture());
        for (long id : db.sql("SELECT id FROM flag WHERE severity = 'high'").query(Long.class).list()) {
            assertThat(body.getValue()).contains("href=\"https://watch.example.org/flags/" + id + "\"");
        }
        assertThat(body.getValue()).contains("2 high priority flags in your areas need your check.", rule("high").title(), "High, in d1/b1/a1/. Measured 27, limit 20",
                "href=\"https://watch.example.org/\"").doesNotContain("W-", "enalty", "Field supervisor", rule("medium").title(), rule("low").title(), "null");
    }

    @Test
    void nobodyElseIsToldWhenFlagsAreLate() {
        raise(rule("high"), "W-1");
        raise(rule("low"), "W-2");
        assertThat(sendAt(0)).isEqualTo(1);
        assertThat(sendAt(3600)).isZero();
        verify(email).sendHtml(eq("s@example.org"), any(), any());
        verify(email, atLeastOnce()).isReady();
        verifyNoMoreInteractions(email);
        assertThat(db.sql("SELECT DISTINCT level FROM flag").query(Integer.class).list()).containsExactly(2); // still reported on the dashboard
        assertThat(summary.isOn()).isFalse();
    }

    @Test
    void aFlagThatBecomesHighGetsItsEmailThen() {
        raise(rule("low"), "W-1");
        assertThat(sendAt(0)).isZero();
        Rule low = rule("low"), next = low.toBuilder().version(low.version() + 1).severity("high").build();
        db.sql("INSERT INTO rule_version (rule_id, version, body) SELECT rule_id, ?, body FROM rule_version WHERE rule_id = ? AND version = ? ON CONFLICT DO NOTHING")
                .params(next.version(), low.id(), low.version()).update();
        raise(next, "W-1");
        raise(next, "W-1");
        assertThat(sendAt(1)).isEqualTo(1);
        assertThat(sendAt(2)).isZero();
        verify(email).sendHtml(eq("s@example.org"), eq("FieldWatch - 1 high priority flag to check"), any());
    }
}
