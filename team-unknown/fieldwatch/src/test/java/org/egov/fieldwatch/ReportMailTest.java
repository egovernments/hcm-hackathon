package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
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
import org.springframework.web.util.HtmlUtils;

/** What the district supervisor and the campaign manager read about flags that were not handled in time. All flags and people are made up. */
@SpringBootTest(properties = {"fieldwatch.alerts.dashboard-url=https://watch.example.org/", "fieldwatch.alerts.lines-per-digest=3"})
class ReportMailTest {
    private static final Instant RAISED = Instant.parse("2026-01-15T05:30:00Z");
    private static final String TITLE = "Flags not handled in time, ";
    private static final String PENALTY =
            "Optional: you may give the field supervisor a penalty for the missed time limit. It is never for a field worker.";

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
    }

    @Autowired FindingStore store;
    @Autowired AlertSender sender;
    @Autowired RuleBook rules;
    @Autowired JdbcClient db;
    @MockBean EmailChannel email;

    @BeforeEach
    void people() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment").update();
        db.sql("INSERT INTO assignment VALUES ('field','d1/b1/',1,'f@example.org'), ('d','d1/',2,'d@example.org'), ('m','d1/',3,'m@example.org'),"
                + " ('other','d2/',2,'o@example.org')").update();
        when(email.isReady()).thenReturn(true);
    }

    private void raise(String severity, String worker, String area) {
        Rule rule = rules.rules().stream().filter(r -> r.severity().equals(severity)).findFirst().orElseThrow();
        store.save(new Finding(rule, "c1", worker, area, LocalDate.of(2026, 1, 15), BigDecimal.valueOf(21), BigDecimal.valueOf(20), RAISED, Map.of()), RAISED);
    }

    private void reportAt(int second) {
        store.escalate(RAISED.plusSeconds(second));
        sender.send(RAISED.plusSeconds(second), RAISED.plusSeconds(second));
    }

    private String mailTo(String to, String subject) {
        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(email).sendHtml(eq(to), eq("FieldWatch - " + subject), body.capture());
        assertThat(body.getValue()).contains("href=\"https://watch.example.org/\"", "href=\"https://watch.example.org/flags/").doesNotContain("null", "{{", "W-");
        return HtmlUtils.htmlUnescape(body.getValue().replaceAll("(?s)<head>.*</head>|<[^>]+>", " ")).replaceAll("[\\s\u00a0]+", " ");
    }

    @Test
    void theDistrictSupervisorFollowsUpAndTheManagerIsInformed() {
        raise("low", "W-1", "d1/b1/a1/");
        raise("high", "W-2", "d1/b1/a1/");
        reportAt(120);
        assertThat(mailTo("d@example.org", TITLE + "2 flags")).contains("Field supervisors in your areas did not handle 2 flags in time. Please follow up with them.",
                "Dashboard: https://watch.example.org/").containsSubsequence("High 1 time limit 30 seconds", "Low 1 time limit 2 minutes",
                "High, in d1/b1/a1/. Field supervisor: field", "Low, in d1/b1/a1/. Field supervisor: field", PENALTY).doesNotContain("For your information");
        assertThat(mailTo("m@example.org", "For your information: " + TITLE + "2 flags")).contains("For your information: field supervisors in your areas did not", PENALTY);
        verify(email, never()).sendHtml(eq("f@example.org"), any(), any());
        verify(email, never()).sendHtml(eq("o@example.org"), any(), any());
    }

    @Test
    void aLongListNamesTheMostUrgentAndCountsTheRest() {
        for (int i = 0; i < 4; i++) raise("low", "W-" + i, "d1/b1/a1/");
        raise("high", "W-9", "d1/b1/a1/");
        reportAt(120);
        assertThat(mailTo("d@example.org", TITLE + "5 flags")).containsSubsequence("High, in", "Low, in", "Low, in", "And 2 more on the dashboard.");
    }

    @Test
    void anAreaWithoutAFieldSupervisorNamesNone() {
        raise("high", "W-1", "d1/b7/a1/");
        reportAt(30);
        assertThat(mailTo("d@example.org", TITLE + "1 flag")).contains("High, in d1/b7/a1/").doesNotContain("Field supervisor:");
    }
}
