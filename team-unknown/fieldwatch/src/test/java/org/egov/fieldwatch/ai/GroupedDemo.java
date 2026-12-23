package org.egov.fieldwatch.ai;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import org.egov.fieldwatch.FieldWatchApplication;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.store.CaseStore;
import org.springframework.boot.SpringApplication;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

/**
 * Starts the engine on this computer only, with a throw-away database and many MADE-UP open flags, to see grouped flags.
 * Sign in as s1 (field supervisor) or d (district supervisor) with the password "demo".
 */
public final class GroupedDemo {
    private static final String RATE = "R-RATE-01", HOURS = "R-HOURS-01", SYNC = "R-SYNC-01", DUPLICATE = "R-DUP-01", MISSED = "R-SKIP-01";

    private final JdbcClient db;
    private final Instant now;
    private int count, worker;

    private GroupedDemo(JdbcClient db, Instant now) {
        this.db = db;
        this.now = now;
    }

    public static void main(String[] args) throws Exception {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        String hash = new BCryptPasswordEncoder(4).encode("demo");
        // Arguments win over anything loaded from .env, so the demo never touches a real database.
        var app = SpringApplication.run(FieldWatchApplication.class,
                "--server.address=127.0.0.1", "--server.port=" + System.getenv().getOrDefault("DEMO_PORT", "8097"),
                "--spring.datasource.url=" + postgres.getJdbcUrl("postgres", "postgres"),
                "--spring.datasource.username=postgres", "--spring.datasource.password=postgres",
                "--fieldwatch.database-url=", "--spring.kafka.bootstrap-servers=", "--fieldwatch.demo.enabled=false",
                "--fieldwatch.day=" + MadeUpHistory.DAY, "--fieldwatch.tenant=" + MadeUpHistory.TENANT, "--fieldwatch.replay-speed=0",
                "--fieldwatch.auth.users=d:" + hash + ",s1:" + hash, "--fieldwatch.ai.enabled=false", "--fieldwatch.ai.first-run-ms=86400000");
        Instant now = app.getBean(CampaignDay.class).now();
        new GroupedDemo(app.getBean(JdbcClient.class), now).load();
        app.getBean(CaseStore.class).group(now);
    }

    private void load() {
        db.sql("INSERT INTO assignment VALUES ('s1','d1/b1/',1,'s1@example.org'), ('d','d1/',2,'d@example.org')").update();
        // Earlier decisions: missing records were nearly always harmless, fast entry was mostly confirmed.
        for (int i = 0; i < 15; i++) {
            decided(SYNC, 30 + i, 24, "DISMISSED", "BULK_ENTRY");
            decided(RATE, 26 + i, 20, "CLOSED", null);
        }
        many(24, SYNC, "d1/b1/a1/", 26, 24);
        many(14, SYNC, "d1/b1/a4/", 28, 24);
        many(7, RATE, "d1/b1/a3/", 26, 20);
        many(12, HOURS, "d1/b1/a2/", 5, 4);
        many(9, DUPLICATE, "d1/b1/a5/", 1, 0);
        String one = nextWorker();
        flag(RATE, one, "d1/b1/a2/", 31, 20, 2, "NEW");
        flag(HOURS, one, "d1/b1/a2/", 9, 4, 2, "NEW");
        flag(DUPLICATE, one, "d1/b1/a2/", 3, 0, 2, "NEW");
        flag(RATE, nextWorker(), "d1/b1/a5/", 74, 20, 1, "NEW"); // so far above the limit that it stays alone
        flag(MISSED, null, "d1/b1/a4/", 34, 20, 3, "NEW");
    }

    private void many(int workers, String rule, String area, int lowest, int limit) {
        for (int i = 0; i < workers; i++) flag(rule, nextWorker(), area, lowest + i % 7, limit, 2 + i % 4, "NEW");
    }

    private void decided(String rule, int measured, int limit, String status, String reason) {
        long id = flag(rule, nextWorker(), "d1/b1/a6/", measured, limit, 72, status);
        event(id, "s1", "START_REVIEW", "NEW", "IN_REVIEW", null, 71);
        event(id, "s1", status.equals("CLOSED") ? "CLOSE" : "DISMISS", "IN_REVIEW", status, reason, 70);
    }

    private String nextWorker() {
        return "W-made-up-" + ++worker;
    }

    private long flag(String rule, String who, String area, int measured, int limit, int hoursAgo, String status) {
        Instant raised = now.minus(Duration.ofHours(hoursAgo));
        long id = db.sql("""
                INSERT INTO flag (fingerprint, rule_id, rule_version, severity, tenant, campaign, worker_ref, area_path, day, measured, threshold,
                                  evidence, event_at, detected_at, status, ack_due_at, close_due_at)
                SELECT ?, rule_id, version, body->>'severity', ?, 'made-up', ?, ?, ?, ?, ?, '{}', ?, ?, ?,
                       CASE body->>'severity' WHEN 'high' THEN ? WHEN 'medium' THEN ? END, CASE body->>'severity' WHEN 'low' THEN NULL ELSE ? END
                FROM rule_version WHERE rule_id = ? ORDER BY version DESC LIMIT 1 RETURNING id""")
                .params(Arrays.asList("grouped-" + count++, MadeUpHistory.TENANT, who, area, raised.atOffset(ZoneOffset.UTC).toLocalDate(), measured, limit,
                        raised.atOffset(ZoneOffset.UTC), raised.atOffset(ZoneOffset.UTC), status, now.plusSeconds(1500).atOffset(ZoneOffset.UTC),
                        now.plusSeconds(10_800).atOffset(ZoneOffset.UTC), now.plusSeconds(86_400).atOffset(ZoneOffset.UTC), rule))
                .query(Long.class).single();
        event(id, "engine", "RAISED", null, "NEW", null, hoursAgo);
        return id;
    }

    private void event(long flag, String actor, String action, String from, String to, String reason, int hoursAgo) {
        db.sql("INSERT INTO flag_event (flag_id, actor, action, from_status, to_status, reason_code, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
                .params(Arrays.asList(flag, actor, action, from, to, reason, now.minus(Duration.ofHours(hoursAgo)).atOffset(ZoneOffset.UTC))).update();
    }
}
