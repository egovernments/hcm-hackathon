package org.egov.fieldwatch.ai;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** Saves runs and insights, and reads back only what a user may see. */
@Repository
class InsightStore {
    /**
     * One of the user's areas must hold the whole insight, at a high enough level. A support insight is also hidden from the
     * supervisor it is about.
     */
    private static final String VISIBLE = """
             EXISTS (SELECT 1 FROM assignment a WHERE a.user_id = :user AND starts_with(i.area_path, a.area_path) AND a.level >= i.min_level)
             AND i.about_user IS DISTINCT FROM :user""";

    private final JdbcClient db;

    InsightStore(JdbcClient db) {
        this.db = db;
    }

    /** Runs that were cut off when the engine stopped. */
    void failUnfinished(Instant now) {
        db.sql("UPDATE ai_run SET status = 'FAILED', problem = 'The engine was restarted', finished_at = ? WHERE status = 'RUNNING'")
                .param(at(now)).update();
    }

    /** True when Claude has already seen exactly these facts, so asking again would only cost money. */
    boolean alreadyAnalysed(String scope, String hash) {
        return db.sql("SELECT source = 'CLAUDE' AND facts_hash = ? FROM ai_run WHERE scope_path = ? AND status = 'DONE' ORDER BY id DESC LIMIT 1")
                .params(hash, scope).query(Boolean.class).optional().orElse(false);
    }

    long start(String scope, String requestedBy, String hash, Instant now) {
        return db.sql("INSERT INTO ai_run (scope_path, requested_by, status, facts_hash, started_at) VALUES (?, ?, 'RUNNING', ?, ?) RETURNING id")
                .params(scope, requestedBy, hash, at(now)).query(Long.class).single();
    }

    void fail(long run, String problem, Instant now) {
        db.sql("UPDATE ai_run SET status = 'FAILED', problem = ?, finished_at = ? WHERE id = ?").params(problem, at(now), run).update();
    }

    /** Open insights that this run did not find again are replaced. A decided insight is never changed or raised again. */
    @Transactional
    void finish(long run, String scope, String source, InsightModel.Answer answer, List<InsightChecker.Checked> insights, int dropped,
                String problem, Instant now) {
        db.sql("UPDATE ai_insight SET status = 'REPLACED' WHERE status = 'OPEN' AND starts_with(area_path, ?)").param(scope).update();
        int priority = 0;
        for (InsightChecker.Checked c : insights) {
            Reply.Item i = c.item();
            db.sql("""
                    INSERT INTO ai_insight (run_id, fingerprint, type, priority, confidence, title, summary, likely_cause, suggested_action,
                                            coaching, area_path, flag_ids, about_user, min_level, source, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::bigint[], ?, ?, ?, ?)
                    ON CONFLICT (fingerprint) DO UPDATE SET run_id = excluded.run_id, priority = excluded.priority, status = 'OPEN',
                      confidence = excluded.confidence, title = excluded.title, summary = excluded.summary, source = excluded.source,
                      likely_cause = excluded.likely_cause, suggested_action = excluded.suggested_action, coaching = excluded.coaching,
                      about_user = excluded.about_user
                    WHERE ai_insight.status = 'REPLACED'""")
                    .params(Arrays.asList(run, c.fingerprint(), i.type().name(), ++priority, i.confidence().name(), i.title(), i.summary(),
                            i.likelyCause(), i.suggestedAction(), i.coaching(), c.areaPath(), c.flagIds().toString().replace('[', '{').replace(']', '}'),
                            c.aboutUser(), c.minLevel(), source, at(now))).update();
        }
        db.sql("""
                UPDATE ai_run SET status = 'DONE', source = ?, model = ?, input_tokens = ?, output_tokens = ?, kept = ?, dropped = ?,
                                  problem = ?, finished_at = ? WHERE id = ?""")
                .params(Arrays.asList(source, answer == null ? null : answer.model(), answer == null ? null : answer.inputTokens(),
                        answer == null ? null : answer.outputTokens(), insights.size(), dropped, problem, at(now), run)).update();
    }

    List<Insights.Insight> list(Viewer viewer, String status) {
        return db.sql("SELECT i.* FROM ai_insight i WHERE i.status = :status AND " + VISIBLE + " ORDER BY i.priority, i.id DESC LIMIT 100")
                .param("status", status).param("user", viewer.userId()).query((rs, n) -> insight(rs)).list();
    }

    Optional<Insights.Insight> find(long id, Viewer viewer) {
        return db.sql("SELECT i.* FROM ai_insight i WHERE i.id = :id AND " + VISIBLE)
                .param("id", id).param("user", viewer.userId()).query((rs, n) -> insight(rs)).optional();
    }

    /** False when someone else decided first, or a newer run replaced it. */
    boolean decide(long id, String status, String reason, String note, String userId, Instant now) {
        return db.sql("UPDATE ai_insight SET status = ?, reason_code = ?, note = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'OPEN'")
                .params(Arrays.asList(status, reason, note, userId, at(now), id)).update() == 1;
    }

    /** The newest run that covers one of the user's areas. */
    Optional<Insights.Run> lastRun(Viewer viewer) {
        return db.sql("""
                SELECT r.* FROM ai_run r WHERE EXISTS (SELECT 1 FROM unnest(:areas::text[]) AS mine(path)
                  WHERE starts_with(mine.path, r.scope_path) OR starts_with(r.scope_path, mine.path)) ORDER BY r.id DESC LIMIT 1""")
                .param("areas", viewer.areaArray()).query((rs, n) -> new Insights.Run(rs.getLong("id"), rs.getString("status"), rs.getString("source"),
                        rs.getString("problem"), time(rs, "started_at"), time(rs, "finished_at"))).optional();
    }

    private static Insights.Insight insight(ResultSet rs) throws SQLException {
        Array ids = rs.getArray("flag_ids");
        return new Insights.Insight(rs.getLong("id"), rs.getString("type"), rs.getInt("priority"), rs.getString("confidence"), rs.getString("title"),
                rs.getString("summary"), rs.getString("likely_cause"), rs.getString("suggested_action"), rs.getString("coaching"),
                rs.getString("area_path"), Arrays.asList((Long[]) ids.getArray()), rs.getString("about_user"), rs.getString("source"),
                rs.getString("status"), rs.getString("reason_code"), rs.getString("note"), rs.getString("decided_by"), time(rs, "decided_at"),
                time(rs, "created_at"));
    }

    private static Instant time(ResultSet rs, String column) throws SQLException {
        OffsetDateTime t = rs.getObject(column, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }

    private static OffsetDateTime at(Instant t) {
        return t.atOffset(ZoneOffset.UTC);
    }
}
