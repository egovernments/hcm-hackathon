package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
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
import java.util.Map;
import org.egov.fieldwatch.alerts.EmailChannel;
import org.egov.fieldwatch.alerts.SummarySender;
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

/** The summaries at 07:00 and 19:00 in India. All flags and people are made up. */
@SpringBootTest(properties = "fieldwatch.environment=Made-up State & UAT")
class SummaryMailTest {
    private static final Instant EVENING = india("2026-01-15T19:00"), MORNING = india("2026-01-16T07:00");

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
    }

    @Autowired FindingStore store;
    @Autowired SummarySender sender;
    @Autowired RuleBook rules;
    @Autowired JdbcClient db;
    @MockBean EmailChannel email;

    private static Instant india(String time) {
        return Instant.parse(time + ":00+05:30");
    }

    @BeforeEach
    void people() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, summary_mail").update();
        db.sql("INSERT INTO assignment VALUES ('s','d1/b1/',1,'s@example.org'), ('d','d1/',2,'d@example.org')").update();
        when(email.isReady()).thenReturn(true);
    }

    private void raise(String severity, String worker, String area, String time) {
        Rule rule = rules.rules().stream().filter(r -> r.severity().equals(severity)).findFirst().orElseThrow();
        store.save(new Finding(rule, "c1", worker, area, LocalDate.of(2026, 1, 15), BigDecimal.valueOf(21), BigDecimal.valueOf(20), india(time), Map.of()),
                india(time));
    }

    private String bodyFor(String to, String subject) {
        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(email).sendHtml(eq(to), eq(subject), body.capture());
        assertThat(body.getValue()).startsWith("<p>Dear Supervisor,</p>").endsWith("<p>- Made-up State &amp; UAT</p>").doesNotContain("null");
        return HtmlUtils.htmlUnescape(body.getValue().replaceAll("</?(b|a|p)[^>]*>", "").replaceAll("\\s+", " "));
    }

    @Test
    void everyoneGetsAShortSummaryOfTheirOwnAreas() {
        raise("high", "W-1", "d1/b1/a1/", "2026-01-15T11:00");
        raise("medium", "W-2", "d1/b1/a1/", "2026-01-15T18:00");
        raise("medium", "W-3", "d1/b2/a9/", "2026-01-15T18:00");
        assertThat(sender.send(EVENING.minusSeconds(1), EVENING)).isZero();
        assertThat(sender.send(EVENING, EVENING)).isEqualTo(2);
        String title = rules.rules().stream().filter(r -> r.severity().equals("high")).findFirst().orElseThrow().title();
        assertThat(bodyFor("s@example.org", "FieldWatch - Evening summary, 15 Jan: 2 new, 2 open"))
                .contains("You have 2 open flag(s) in d1/b1/ waiting for your review.", title + " (1)",
                        "Since 15 Jan, 07:00: 2 new (High 1, Medium 1, Low 0) and 0 handled.",
                        "Please check first: 1 past the deadline, 1 due before the next summary.", "not proof of wrongdoing", "Please log in to http")
                .doesNotContain("W-1", "a1", "b2", "escalated");
        assertThat(bodyFor("d@example.org", "FieldWatch - Evening summary, 15 Jan: 3 new, 3 open")).doesNotContain("W-");
        assertThat(sender.send(EVENING.plusSeconds(5), EVENING.plusSeconds(5))).isZero();
    }

    @Test
    void theMorningGoesOnWhereTheEveningStopped() {
        raise("medium", "W-1", "d1/b1/a1/", "2026-01-15T12:00");
        sender.send(EVENING.plusSeconds(600), EVENING); // ten minutes late
        raise("medium", "W-2", "d1/b1/a1/", "2026-01-15T19:05"); // counted by then
        raise("low", "W-3", "d1/b1/a1/", "2026-01-15T22:00");
        clearInvocations(email);
        assertThat(sender.send(MORNING, MORNING)).isEqualTo(2);
        assertThat(bodyFor("s@example.org", "FieldWatch - Morning summary, 16 Jan: 1 new, 3 open")).contains("Since 15 Jan, 19:10: 1 new ");
    }

    @Test
    void whatWasHandledIsCountedOnceAndByHowItEnded() {
        for (int i = 1; i <= 3; i++) raise("medium", "W-" + i, "d1/b1/a1/", "2026-01-15T09:00");
        finish("W-1", "DISMISSED", "2026-01-15T10:00");
        finish("W-2", "CLOSED", "2026-01-15T11:00");
        sender.send(EVENING, EVENING);
        assertThat(bodyFor("s@example.org", "FieldWatch - Evening summary, 15 Jan: 3 new, 1 open")).contains("2 handled (Closed 1, Dismissed 1).");
        finish("W-3", "DISMISSED", "2026-01-15T20:00");
        clearInvocations(email);
        sender.send(MORNING, MORNING); // nothing is new or open, but the last flag was handled
        assertThat(bodyFor("s@example.org", "FieldWatch - Morning summary, 16 Jan: 0 new, 0 open"))
                .contains("0 new and 1 handled (Closed 0, Dismissed 1).").doesNotContain("Please check first");
    }

    private void finish(String worker, String status, String time) {
        db.sql("UPDATE flag SET status = ? WHERE worker_ref = ?").params(status, worker).update();
        db.sql("INSERT INTO flag_event (flag_id, actor, action, to_status, at) SELECT id, 's', 'DECIDED', ?, ?::timestamptz FROM flag WHERE worker_ref = ?")
                .params(status, time + ":00+05:30", worker).update();
    }

    @Test
    void onlyHighAndEscalatedFlagsGetAnEmailOfTheirOwn() {
        raise("high", "W-1", "d1/b1/a1/", "2026-01-15T11:00");
        raise("medium", "W-2", "d1/b1/a1/", "2026-01-15T11:00");
        raise("low", "W-3", "d1/b1/a1/", "2026-01-15T11:00");
        String waiting = "SELECT f.severity || ' ' || o.recipient FROM outbox o JOIN flag f ON f.id = o.flag_id ORDER BY o.id";
        assertThat(db.sql(waiting).query(String.class).list()).containsExactly("high s@example.org");
        db.sql("UPDATE flag SET ack_due_at = NULL WHERE severity = 'high'").update();
        store.escalate(india("2026-01-15T15:00"));
        assertThat(db.sql(waiting).query(String.class).list()).containsExactly("high s@example.org", "medium d@example.org");
    }

    @Test
    void nothingNewAndNothingOpenSendsNothing() {
        raise("low", "W-1", "d1/b2/a1/", "2026-01-15T12:00");
        db.sql("UPDATE flag SET status = 'DISMISSED', detected_at = ?::timestamptz").param("2026-01-14T00:00:00Z").update();
        assertThat(sender.send(EVENING, EVENING)).isZero();
        verify(email, never()).sendHtml(any(), any(), any());
        assertThat(db.sql("SELECT DISTINCT state FROM summary_mail").query(String.class).list()).containsExactly("SKIPPED");
    }

    @Test
    void aSummaryMissedForTooLongIsLeftToTheNext() {
        raise("medium", "W-1", "d1/b1/a1/", "2026-01-15T12:00");
        assertThat(sender.send(EVENING.plusSeconds(6 * 3600 + 1), EVENING)).isZero();
        when(email.isReady()).thenReturn(false);
        assertThat(sender.send(EVENING, EVENING)).isZero();
        assertThat(db.sql("SELECT count(*) FROM summary_mail").query(Long.class).single()).isZero();
    }

    @Test
    void aFailedSummaryIsTriedAgainThreeTimes() {
        db.sql("DELETE FROM assignment WHERE user_id = 'd'").update();
        raise("medium", "W-1", "d1/b1/a1/", "2026-01-15T12:00");
        doThrow(new KafkaException("down")).when(email).sendHtml(any(), any(), any());
        int[][] triesByMinute = {{0, 1}, {0, 1}, {1, 2}, {5, 2}, {6, 3}, {21, 4}, {60, 4}}; // waits 1, 5 and 15 minutes
        for (int[] t : triesByMinute) {
            sender.send(EVENING, EVENING.plusSeconds(60L * t[0]));
            verify(email, times(t[1])).sendHtml(any(), any(), any());
        }
        assertThat(db.sql("SELECT state FROM summary_mail").query(String.class).single()).isEqualTo("FAILED");
    }
}
