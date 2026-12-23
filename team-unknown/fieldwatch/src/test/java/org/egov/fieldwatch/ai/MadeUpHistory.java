package org.egov.fieldwatch.ai;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.Arrays;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * MADE-UP flags for tests and the local demo. Nothing here comes from a campaign.
 * One district: s1 looks after d1/b1/, s2 after d1/b2/, d is their district supervisor.
 */
public final class MadeUpHistory {
    /** The tenant of the made-up flags. The engine must be started with it, because the AI reads only its own tenant\'s flags. */
    public static final String TENANT = "aa";
    public static final LocalDate DAY = LocalDate.parse("2026-01-15");
    private static final String RATE = "R-RATE-01", HOURS = "R-HOURS-01", DUPLICATE = "R-DUP-01";

    private final JdbcClient db;
    private int count;

    private MadeUpHistory(JdbcClient db) {
        this.db = db;
    }

    public static void load(JdbcClient db) {
        new MadeUpHistory(db).load();
    }

    private void load() {
        db.sql("""
                INSERT INTO assignment VALUES ('s1','d1/b1/',1,'s1@example.org'), ('s2','d1/b2/',1,'s2@example.org'),
                  ('d','d1/',2,'d@example.org'), ('other','d2/',2,'other@example.org')""").update();
        // The same worker enters records together each evening, and it is always dismissed for that reason.
        for (int ago = 5; ago >= 1; ago--) {
            long f = flag(RATE, "W-made-up-1", "d1/b1/a1/", ago, 19, 24 + ago, 20);
            review(f, "s1", 30);
            finish(f, "s1", 55, "DISMISSED", "BULK_ENTRY", "Entered together after the visits", "{\"contact_made\":\"CALL\"}");
        }
        flag(RATE, "W-made-up-1", "d1/b1/a1/", 0, 19, 31, 20);
        // One evening raises three kinds of flags about one worker.
        flag(RATE, "W-made-up-2", "d1/b1/a2/", 0, 22, 27, 20);
        flag(HOURS, "W-made-up-2", "d1/b1/a2/", 0, 22, 9, 4);
        flag(DUPLICATE, "W-made-up-2", "d1/b1/a2/", 0, 22, 3, 1);
        // Closed within minutes, without a call or visit, and the same thing is back the next day. Some were also late.
        for (int ago = 4; ago >= 1; ago--) {
            long f = flag(RATE, "W-made-up-3", "d1/b2/a3/", ago, 11, 40 + ago, 20);
            if (ago <= 3) late(f);
            review(f, "s2", 300);
            finish(f, "s2", 302, "CLOSED", null, null, "{\"contact_made\":\"NONE\",\"action_type\":\"OTHER\",\"finding\":\"ok\",\"outcome\":\"done, spoke to Made-Up Name\"}");
        }
        flag(RATE, "W-made-up-3", "d1/b2/a3/", 0, 11, 45, 20);
        // Late work spreads: one worker, then two, then three.
        for (int ago = 2; ago >= 0; ago--) {
            for (int w = 0; w <= 2 - ago; w++) flag(HOURS, "W-made-up-" + (4 + w), "d1/b2/a4/", ago, 23, 6 + w, 4);
        }
    }

    private long flag(String rule, String worker, String area, int daysAgo, int hour, int measured, int limit) {
        LocalDate day = DAY.plusDays(2).minusDays(daysAgo); // the engine's clock stands two days after the campaign day began
        OffsetDateTime raised = at(day, hour);
        long id = db.sql("""
                INSERT INTO flag (fingerprint, rule_id, rule_version, severity, tenant, campaign, worker_ref, area_path, day, measured, threshold,
                                  evidence, event_at, detected_at)
                SELECT ?, rule_id, version, body->>'severity', ?, 'made-up', ?, ?, ?, ?, ?, '{}', ?, ? FROM rule_version
                WHERE rule_id = ? ORDER BY version DESC LIMIT 1 RETURNING id""")
                .params("made-up-" + count++, TENANT, worker, area, day, measured, limit, raised, raised, rule).query(Long.class).single();
        event(id, "engine", "RAISED", null, "NEW", null, null, 0);
        return id;
    }

    private void late(long flag) {
        db.sql("UPDATE flag SET level = 2 WHERE id = ?").param(flag).update();
        event(flag, "engine", "ESCALATED", "NEW", "NEW", null, null, 240);
    }

    private void review(long flag, String user, int minutes) {
        event(flag, user, "START_REVIEW", "NEW", "IN_REVIEW", null, null, minutes);
    }

    private void finish(long flag, String user, int minutes, String status, String reason, String note, String context) {
        db.sql("UPDATE flag SET status = ?, context = ?::jsonb WHERE id = ?").params(status, context, flag).update();
        event(flag, user, status.equals("CLOSED") ? "CLOSE" : "DISMISS", "IN_REVIEW", status, reason, note, minutes);
    }

    private void event(long flag, String actor, String action, String from, String to, String reason, String note, int minutes) {
        OffsetDateTime raised = db.sql("SELECT detected_at FROM flag WHERE id = ?").param(flag).query(OffsetDateTime.class).single();
        db.sql("INSERT INTO flag_event (flag_id, actor, action, from_status, to_status, reason_code, note, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
                .params(Arrays.asList(flag, actor, action, from, to, reason, note, raised.plusMinutes(minutes))).update();
    }

    private static OffsetDateTime at(LocalDate day, int hour) {
        return day.atTime(hour, 0).atOffset(java.time.ZoneOffset.ofHoursMinutes(5, 30));
    }
}
