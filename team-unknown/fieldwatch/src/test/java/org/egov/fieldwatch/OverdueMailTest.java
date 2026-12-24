package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.egov.fieldwatch.alerts.AlertSender;
import org.egov.fieldwatch.alerts.EmailChannel;
import org.egov.fieldwatch.alerts.OverdueSender;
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
import org.springframework.kafka.KafkaException;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.util.HtmlUtils;

/** Emails about flags that stay open too long, with the short times of the demo. All flags and people are made up. */
@SpringBootTest(properties = {"fieldwatch.overdue.high=30s", "fieldwatch.overdue.medium=1m", "fieldwatch.overdue.low=2m", "fieldwatch.overdue.gap=30s",
    "fieldwatch.overdue.rows=3", "fieldwatch.alerts.dashboard-url=https://watch.example.org", "fieldwatch.run-every-ms=86400000"})
class OverdueMailTest {
    private static final Instant RAISED = Instant.parse("2026-01-15T05:30:00Z");
    private static final String DISTRICT = "d@example.org", MANAGER = "m@example.org", PENALTY = "you may decide on a penalty for a supervisor";

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
    }

    @Autowired FindingStore store;
    @Autowired OverdueSender sender;
    @Autowired AlertSender alerts;
    @Autowired RuleBook rules;
    @Autowired JdbcClient db;
    @MockBean EmailChannel email;

    @BeforeEach
    void people() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, overdue_mail").update();
        db.sql("INSERT INTO assignment VALUES ('s','d1/b1/',1,'s@example.org'), ('d','d1/',2,'d@example.org'), ('d2','d2/',2,'d2@example.org'),"
                + " ('m','d1/',3,'m@example.org'), ('m','d2/',3,'m@example.org'), ('n','d1/',4,'n@example.org')").update();
        when(email.isReady()).thenReturn(true);
    }

    private void raise(String severity, String worker, String area, int second) {
        Rule rule = rules.rules().stream().filter(r -> r.severity().equals(severity)).findFirst().orElseThrow();
        store.save(new Finding(rule, "c1", worker, area, LocalDate.of(2026, 1, 15), BigDecimal.valueOf(21), BigDecimal.valueOf(20), RAISED, Map.of()),
                RAISED.plusSeconds(second));
    }

    private int sendAt(int second) {
        Instant now = RAISED.plusSeconds(second);
        return sender.send(now, now);
    }

    private String mailTo(String to, String subject) {
        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(email).sendHtml(eq(to), eq("FieldWatch - " + (to.equals(MANAGER) ? "For your information: " : "") + "Flags still open: " + subject), body.capture());
        assertThat(body.getValue()).doesNotContain("null", "{{").contains("href=\"https://watch.example.org/\"");
        return HtmlUtils.htmlUnescape(body.getValue().replaceAll("(?s)<head>.*</head>|<[^>]+>", " ")).replaceAll("[\\s\u00a0]+", " ");
    }

    @Test
    void bothHearOfAFlagOnceItsTimeIsOverAndOnlyTheManagerReadsAboutAPenalty() {
        raise("high", "W-1", "d1/b1/a1/", 0);
        assertThat(sendAt(29)).isZero();
        assertThat(sendAt(30)).isEqualTo(2);
        assertThat(mailTo(DISTRICT, "1 flag")).contains("Field supervisors in your areas have not finished 1 flag in the time allowed. Please follow up with them.",
                "High 1 open for 30 seconds or longer",
                "High, in d1/b1/a1/, open for 30 seconds. Field supervisor: s ", "Dashboard: https://watch.example.org/").doesNotContain("W-1", "enalty", "For your information");
        assertThat(mailTo(MANAGER, "1 flag")).contains("For your information: field supervisors in your areas have not finished 1 flag in the time allowed.",
                "Field supervisor: s ", PENALTY,
                "never for a field worker.", "Dashboard: https://watch.example.org/").doesNotContain("W-1");
        verify(email, never()).sendHtml(eq("s@example.org"), any(), any());
        verify(email, never()).sendHtml(eq("n@example.org"), any(), any());
    }

    @Test
    void eachSeverityHasItsOwnTimeAndEveryEmailListsAllThatAreStillOpen() {
        for (String severity : List.of("high", "medium", "low")) raise(severity, "W-" + severity, "d1/b1/a1/", 0);
        assertThat(List.of(sendAt(30), sendAt(59), sendAt(60), sendAt(119), sendAt(120), sendAt(600))).containsExactly(2, 0, 2, 0, 2, 0);
        verify(email).sendHtml(eq(DISTRICT), eq("FieldWatch - Flags still open: 1 flag"), any());
        verify(email).sendHtml(eq(DISTRICT), eq("FieldWatch - Flags still open: 2 flags"), any());
        assertThat(mailTo(DISTRICT, "3 flags")).containsSubsequence("High 1 open for 30 seconds", "Medium 1 open for 1 minute",
                "Low 1 open for 2 minutes");
    }

    @Test
    void aFinishedFlagIsNotInTheEmail() {
        raise("high", "W-1", "d1/b1/a1/", 0);
        raise("high", "W-2", "d1/b1/a1/", 0);
        db.sql("UPDATE flag SET status = 'DISMISSED' WHERE worker_ref = 'W-1'").update();
        db.sql("UPDATE flag SET status = 'IN_REVIEW' WHERE worker_ref = 'W-2'").update();
        assertThat(sendAt(60)).isEqualTo(2);
        mailTo(DISTRICT, "1 flag");
        db.sql("UPDATE flag SET status = 'CLOSED'").update();
        assertThat(sendAt(600)).isZero();
    }

    @Test
    void everyoneHearsOnlyOfTheirOwnAreas() {
        raise("high", "W-1", "d1/b1/a1/", 0);
        raise("high", "W-2", "d2/b9/a1/", 0);
        assertThat(sendAt(30)).isEqualTo(3);
        assertThat(mailTo(DISTRICT, "1 flag")).doesNotContain("d2/");
        assertThat(mailTo("d2@example.org", "1 flag")).doesNotContain("d1/");
        mailTo(MANAGER, "2 flags");
    }

    @Test
    void manyFlagsAreOneEmailAndTheGapHoldsTheNext() {
        for (int i = 0; i < 5; i++) raise("high", "W-" + i, "d1/b1/a1/", 0);
        raise("high", "W-later", "d1/b1/a1/", 10);
        assertThat(sendAt(30)).isEqualTo(2);
        assertThat(mailTo(DISTRICT, "5 flags")).contains("And 2 more on the dashboard.");
        assertThat(List.of(sendAt(40), sendAt(59), sendAt(60))).containsExactly(0, 0, 2);
        mailTo(DISTRICT, "6 flags");
    }

    @Test
    void anEmailThatWasNotTakenIsTriedAgainAndThenSentOnce() {
        db.sql("DELETE FROM assignment WHERE user_id <> 'd'").update();
        raise("high", "W-1", "d1/b1/a1/", 0);
        doThrow(new KafkaException("down")).when(email).sendHtml(any(), any(), any());
        assertThat(sendAt(30)).isZero();
        assertThat(sendAt(80)).isZero();
        verify(email, times(1)).sendHtml(any(), any(), any());
        doNothing().when(email).sendHtml(any(), any(), any());
        clearInvocations(email);
        assertThat(sendAt(90)).isEqualTo(1);
        assertThat(sendAt(95)).isZero();
        verify(email, times(1)).sendHtml(any(), any(), any());
    }

    @Test
    void twoEnginesAtOnceSendItOnce() throws Exception {
        raise("high", "W-1", "d1/b1/a1/", 0);
        doAnswer(call -> {
            Thread.sleep(300);
            return null;
        }).when(email).sendHtml(any(), any(), any());
        ExecutorService engines = Executors.newFixedThreadPool(2);
        try {
            Callable<Integer> run = () -> sendAt(30);
            for (Future<Integer> engine : engines.invokeAll(List.of(run, run))) engine.get();
        } finally {
            engines.shutdown();
        }
        verify(email, times(1)).sendHtml(eq(DISTRICT), any(), any());
        verify(email, times(1)).sendHtml(eq(MANAGER), any(), any());
    }

    @Test
    void anEarlierDayPlayedAfterALaterOneStillHasItsEmail() {
        raise("high", "W-1", "d1/b1/a1/", 86400);
        assertThat(sendAt(86430)).isEqualTo(2);
        db.sql("TRUNCATE outbox, flag_event, flag").update();
        raise("high", "W-2", "d1/b1/a1/", 0);
        assertThat(sender.send(RAISED.plusSeconds(30), RAISED.plusSeconds(90000))).isEqualTo(2); // only the campaign goes back, not the real time
    }

    @Test
    void aFlagThatMovedUpIsOnlyInTheListAndNotInAnEmailOfItsOwn() {
        raise("high", "W-1", "d1/b1/a1/", 0);
        Instant late = RAISED.plusSeconds(7200);
        store.escalate(late);
        store.escalate(late.plusSeconds(7200));
        assertThat(alerts.send(late.plusSeconds(7200), late)).isEqualTo(1);
        verify(email, times(1)).send(any(), any(), any());
        verify(email).send(eq("s@example.org"), any(), any());
        assertThat(db.sql("SELECT level || ' ' || state FROM outbox ORDER BY level").query(String.class).list()).containsExactly("1 SENT", "2 SKIPPED", "3 SKIPPED");
        assertThat(sendAt(14400)).isEqualTo(2);
        mailTo(DISTRICT, "1 flag");
    }

    @Test
    void nothingIsSentWithoutAMailService() {
        raise("high", "W-1", "d1/b1/a1/", 0);
        when(email.isReady()).thenReturn(false);
        assertThat(sendAt(30)).isZero();
        assertThat(db.sql("SELECT count(*) FROM overdue_mail").query(Long.class).single()).isZero();
    }
}
