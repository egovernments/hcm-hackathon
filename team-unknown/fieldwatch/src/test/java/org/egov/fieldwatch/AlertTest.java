package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Map;
import org.egov.fieldwatch.alerts.AlertSender;
import org.egov.fieldwatch.alerts.EmailChannel;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.store.CaseStore;
import org.egov.fieldwatch.store.FindingStore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.KafkaException;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** With all emails switched on, and the time limits as they are set: 30 seconds, 1 minute and 2 minutes. */
@SpringBootTest(properties = {"fieldwatch.alerts.severities=high,medium,low", "fieldwatch.alerts.reports=true"})
class AlertTest {
    private static final Instant NOW = Instant.parse("2026-01-15T06:10:00Z");

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
    }

    @Autowired FindingStore store;
    @Autowired CaseStore cases;
    @Autowired AlertSender sender;
    @Autowired RuleBook rules;
    @Autowired JdbcClient db;
    @MockBean EmailChannel email;

    @BeforeEach
    void people() {
        db.sql("TRUNCATE outbox, flag_event, flag, assignment, flag_case, flag_case_item").update();
        db.sql("INSERT INTO assignment VALUES ('s','d1/b1/',1,'s@example.org'), ('d','d1/',2,'d@example.org'), ('m','d1/',3,'m@example.org')").update();
        when(email.isReady()).thenReturn(true);
    }

    void raise(String severity, String worker) {
        Rule rule = rules.rules().stream().filter(r -> r.severity().equals(severity)).findFirst().orElseThrow();
        store.save(new Finding(rule, "c1", worker, "d1/b1/a1/", LocalDate.of(2026, 1, 15), BigDecimal.valueOf(21),
                BigDecimal.valueOf(20), NOW, Map.of()), NOW);
    }

    /** The same rule in its next version, with another severity. */
    void raiseAgain(String was, String severity, String worker, Instant now) {
        Rule rule = rules.rules().stream().filter(r -> r.severity().equals(was)).findFirst().orElseThrow();
        Rule next = rule.toBuilder().version(rule.version() + 1).severity(severity).build();
        db.sql("INSERT INTO rule_version (rule_id, version, body) SELECT rule_id, ?, body FROM rule_version WHERE rule_id = ? AND version = ? ON CONFLICT DO NOTHING")
                .params(next.version(), rule.id(), rule.version()).update();
        store.save(new Finding(next, "c1", worker, "d1/b1/a1/", LocalDate.of(2026, 1, 15), BigDecimal.valueOf(21),
                BigDecimal.valueOf(20), NOW, Map.of()), now);
    }

    int sendAt(Duration later) {
        return sender.send(NOW.plus(later), NOW.plus(later));
    }

    int level() {
        return db.sql("SELECT level FROM flag").query(Integer.class).single();
    }

    @Test
    void highFlagSendsOneEmailOnly() {
        raise("high", "W-1");
        assertThat(sendAt(Duration.ZERO)).isEqualTo(1);
        assertThat(sendAt(Duration.ofMinutes(1))).isZero();
        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(email, times(1)).sendHtml(eq("s@example.org"), eq("FieldWatch - 1 high priority flag to check"), body.capture());
        assertThat(body.getValue()).contains("Measured 21, limit 20", "d1/b1/a1/", "/flags/").doesNotContain("W-1");
    }

    @ParameterizedTest
    @ValueSource(strings = {"medium", "low"})
    void otherFlagsShareOneEmailBeforeTheirTimeIsUp(String severity) {
        raise(severity, "W-1");
        raise(severity, "W-2");
        assertThat(sendAt(Duration.ZERO)).isEqualTo(1);
        verify(email).sendHtml(eq("s@example.org"), eq("FieldWatch - 2 flags to check"), any());
    }

    @Test
    void aLongDigestListsFiftyFlagsAndLinksToTheRest() {
        for (int i = 0; i < 51; i++) raise("medium", "W-" + i);
        assertThat(sendAt(Duration.ZERO)).isEqualTo(1);
        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(email).sendHtml(any(), eq("FieldWatch - 51 flags to check"), body.capture());
        assertThat(body.getValue().split("Measured ")).hasSize(51); // the text before the first flag, then 50 flags
        assertThat(body.getValue()).contains("And 1 more on the dashboard.", "A flag is just a heads-up.");
        assertThat(db.sql("SELECT DISTINCT state FROM outbox").query(String.class).list()).containsExactly("SENT");
    }

    @Test
    void failedEmailIsRetriedThreeTimesThenMarkedFailed() {
        doThrow(new KafkaException("down")).when(email).sendHtml(any(), any(), any());
        raise("high", "W-1");
        int[][] triesByMinute = {{0, 1}, {0, 1}, {1, 2}, {5, 2}, {6, 3}, {20, 3}, {21, 4}, {60, 4}}; // waits 1, 5 and 15 minutes
        for (int[] t : triesByMinute) {
            sendAt(Duration.ofMinutes(t[0]));
            verify(email, times(t[1])).sendHtml(any(), any(), any());
        }
        assertThat(db.sql("SELECT state FROM outbox").query(String.class).single()).isEqualTo("FAILED");
    }

    @Test
    void retryWorksWhenKafkaIsBack() {
        doThrow(new KafkaException("down")).doNothing().when(email).sendHtml(any(), any(), any());
        raise("high", "W-1");
        assertThat(sender.send(NOW, NOW)).isZero();
        assertThat(sender.send(NOW, NOW.plusSeconds(60))).isEqualTo(1);
    }

    @ParameterizedTest
    @CsvSource({"high,30", "medium,60", "low,120"})
    void anUnopenedFlagIsReportedOnceToEveryoneAboveTogether(String severity, int seconds) {
        raise(severity, "W-1");
        Instant due = NOW.plusSeconds(seconds);
        assertThat(store.escalate(due.minusSeconds(1))).isZero();
        assertThat(store.escalate(due)).isEqualTo(1);
        assertThat(store.escalate(due.plus(Duration.ofDays(9)))).isZero();
        assertThat(level()).isEqualTo(2);
        assertThat(db.sql("SELECT recipient FROM outbox WHERE level = 2 AND next_try_at = ? ORDER BY recipient").param(due.atOffset(ZoneOffset.UTC))
                .query(String.class).list()).containsExactly("d@example.org", "m@example.org");
        assertThat(db.sql("SELECT actor || ' ' || from_status || ' ' || to_status || ' ' || note || ' ' || changes FROM flag_event WHERE action = 'ESCALATED' AND at = ?")
                .param(due.atOffset(ZoneOffset.UTC)).query(String.class).list()).containsExactly("engine NEW NEW Review not started in time {\"level\": 2}");
        assertThat(db.sql("SELECT row_version FROM flag").query(Integer.class).single()).isEqualTo(1);
    }

    /** A whole day of flags can be late at once. */
    @Test
    void whatIsReportedTogetherIsOneEmailForEachPerson() {
        raise("high", "W-1");
        raise("low", "W-2");
        db.sql("UPDATE outbox SET state = 'SENT'").update();
        assertThat(store.escalate(NOW.plusSeconds(120))).isEqualTo(2);
        assertThat(sendAt(Duration.ofSeconds(120))).isEqualTo(2);
        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(email).sendHtml(eq("d@example.org"), eq("FieldWatch - Flags not handled in time, 2 flags"), body.capture());
        verify(email).sendHtml(eq("m@example.org"), eq("FieldWatch - For your information: Flags not handled in time, 2 flags"), any());
        assertThat(body.getValue()).contains("Field supervisors in your areas did not handle 2 flags in time.").doesNotContain("W-1", "W-2");
    }

    /** Flags of a group had a day more. Now each one keeps its own time. */
    @Test
    void aGroupedFlagHasNoMoreTimeThanOthers() {
        for (int i = 0; i < 5; i++) raise("high", "W-" + i);
        assertThat(cases.group(NOW)).isEqualTo(5);
        assertThat(store.escalate(NOW.plusSeconds(29))).isZero();
        assertThat(store.escalate(NOW.plusSeconds(30))).isEqualTo(5);
    }

    /** Low flags had no deadline before 24 December 2026. */
    @Test
    void anOlderFlagWithoutADeadlineGetsOneAtTheNextRun() {
        raise("low", "W-1");
        db.sql("UPDATE flag SET ack_due_at = NULL").update();
        db.sql("DELETE FROM outbox").update();
        assertThat(store.escalate(NOW.plus(Duration.ofDays(1)))).isZero();
        Rule rule = rules.rules().stream().filter(r -> r.severity().equals("low")).findFirst().orElseThrow();
        Instant later = NOW.plus(Duration.ofDays(1));
        store.save(new Finding(rule, "c1", "W-1", "d1/b1/a1/", LocalDate.of(2026, 1, 15), BigDecimal.valueOf(21), BigDecimal.valueOf(20), NOW, Map.of()), later);
        assertThat(db.sql("SELECT recipient FROM outbox").query(String.class).list()).containsExactly("s@example.org");
        assertThat(store.escalate(later.plusSeconds(119))).isZero();
        assertThat(store.escalate(later.plusSeconds(120))).isEqualTo(1);
    }

    @Test
    void reviewedFlagGoesUpOnlyWhenNotClosedInTime() {
        raise("high", "W-1");
        db.sql("UPDATE flag SET status = 'IN_REVIEW', ack_due_at = NULL").update();
        assertThat(store.escalate(NOW.plus(Duration.ofMinutes(239)))).isZero();
        assertThat(store.escalate(NOW.plus(Duration.ofMinutes(240)))).isEqualTo(1);
        assertThat(store.escalate(NOW.plus(Duration.ofDays(2)))).isZero();
        assertThat(level()).isEqualTo(2);
    }

    @Test
    void anUnopenedFlagTakesTheNewSeverityWithItsDeadlinesAndAlert() {
        raise("low", "W-1");
        Instant later = NOW.plus(Duration.ofHours(1));
        raiseAgain("low", "high", "W-1", later);
        raiseAgain("low", "high", "W-1", later.plusSeconds(60)); // the next run changes nothing more
        assertThat(db.sql("SELECT severity FROM flag").query(String.class).single()).isEqualTo("high");
        assertThat(store.escalate(later.plusSeconds(29))).isZero();
        assertThat(store.escalate(later.plusSeconds(30))).isEqualTo(1);
    }

    @Test
    void aFlagThatIsLowNowHasTheTimeOfALowOne() {
        raise("high", "W-1");
        raiseAgain("high", "low", "W-1", NOW.plusSeconds(20));
        assertThat(store.escalate(NOW.plusSeconds(139))).isZero();
        assertThat(store.escalate(NOW.plusSeconds(140))).isEqualTo(1);
        assertThat(db.sql("SELECT severity FROM flag").query(String.class).single()).isEqualTo("low");
    }

    @Test
    void aFlagThatSomebodyOpenedKeepsItsSeverity() {
        raise("high", "W-1");
        db.sql("UPDATE flag SET status = 'IN_REVIEW'").update();
        raiseAgain("high", "low", "W-1", NOW.plusSeconds(60));
        assertThat(db.sql("SELECT severity FROM flag").query(String.class).single()).isEqualTo("high");
    }

    @Test
    void finishedFlagsAndMissingKafkaSendNothing() {
        raise("high", "W-1");
        when(email.isReady()).thenReturn(false);
        assertThat(sendAt(Duration.ZERO)).isZero();
        assertThat(db.sql("SELECT state FROM outbox").query(String.class).single()).isEqualTo("PENDING");
        when(email.isReady()).thenReturn(true);
        db.sql("UPDATE flag SET status = 'DISMISSED'").update();
        assertThat(sendAt(Duration.ZERO)).isZero();
        verify(email, never()).sendHtml(any(), any(), any());
        assertThat(db.sql("SELECT state FROM outbox").query(String.class).single()).isEqualTo("SKIPPED");
    }
}
