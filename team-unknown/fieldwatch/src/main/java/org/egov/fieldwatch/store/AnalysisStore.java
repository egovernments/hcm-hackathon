package org.egov.fieldwatch.store;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.egov.fieldwatch.config.JsonText;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** The analyses that somebody started, newest last. The last completed one holds the bookmark. */
@Repository
public class AnalysisStore {
    public enum Scope { NEW, ALL }

    public enum Status { QUEUED, RUNNING, COMPLETED, PARTIAL, FAILED }

    public enum RuleStatus { PENDING, DONE, WAITS_FOR_DAY_END, FAILED }

    public record RuleResult(String ruleId, String title, RuleStatus status, int flagsRaised, int flagsUpdated) {}

    public record Problem(String code, String message) {}

    /** dataFrom and dataUntil are campaign time. The other times are real. */
    public record Analysis(long id, Scope scope, Status status, LocalDate fromDay, Instant dataFrom, Instant dataUntil, Long newRecords, Integer workers,
                           long tailRecords, int daysDone, int daysTotal, List<RuleResult> byRule, Problem problem, String createdBy, Instant createdAt,
                           Instant startedAt, Instant finishedAt, Instant changedAt) {}

    private static final TypeReference<List<RuleResult>> RESULTS = new TypeReference<>() {};

    private final JdbcClient db;
    private final ObjectMapper mapper;

    AnalysisStore(JdbcClient db, ObjectMapper mapper) {
        this.db = db;
        this.mapper = mapper;
    }

    /** Empty when one is waiting or running already. The database decides, so two clicks at the same moment start one. */
    public Optional<Analysis> create(Scope scope, LocalDate fromDay, Instant from, Instant until, String user) {
        return db.sql("""
                INSERT INTO analysis (scope, from_day, data_from, data_until, created_by) VALUES (:scope, :day, :from, :until, :user)
                ON CONFLICT DO NOTHING RETURNING *""").param("scope", scope.name()).param("day", fromDay).param("from", FindingStore.at(from))
                .param("until", FindingStore.at(until)).param("user", user).query(this::analysis).optional();
    }

    public Optional<Analysis> open() {
        return db.sql("SELECT * FROM analysis WHERE status IN ('QUEUED','RUNNING')").query(this::analysis).optional();
    }

    /** The one whose end is the bookmark. */
    public Optional<Analysis> lastCompleted() {
        return last(Set.of(Status.COMPLETED));
    }

    /** The last one that has read something, for a restart. */
    public Optional<Analysis> lastRead() {
        return last(Set.of(Status.COMPLETED, Status.PARTIAL));
    }

    private Optional<Analysis> last(Set<Status> status) {
        return db.sql("SELECT * FROM analysis WHERE status IN (:status) ORDER BY id DESC LIMIT 1")
                .param("status", status.stream().map(Enum::name).toList()).query(this::analysis).optional();
    }

    /** Newest first. No ids: all of them. */
    public List<Analysis> list(Set<Long> ids, int limit, long offset) {
        return db.sql("SELECT * FROM analysis WHERE :all OR id = ANY(:ids) ORDER BY id DESC LIMIT :limit OFFSET :offset").param("all", ids.isEmpty())
                .param("ids", ids.toArray(Long[]::new)).param("limit", limit).param("offset", offset).query(this::analysis).list();
    }

    public long count(Set<Long> ids) {
        return db.sql("SELECT count(*) FROM analysis WHERE :all OR id = ANY(:ids)").param("all", ids.isEmpty()).param("ids", ids.toArray(Long[]::new))
                .query(Long.class).single();
    }

    public void started(long id, int days, List<RuleResult> byRule) {
        update(id, "status = 'RUNNING', started_at = now(), days_total = :days, by_rule = :rules::jsonb", Map.of("days", days, "rules", json(byRule)));
    }

    public void found(long id, long records, int workers, long tail) {
        update(id, "new_records = :records, workers = :workers, tail_records = :tail", Map.of("records", records, "workers", workers, "tail", tail));
    }

    public void progress(long id, int daysDone, List<RuleResult> byRule) {
        update(id, "days_done = :days, by_rule = :rules::jsonb", Map.of("days", daysDone, "rules", json(byRule)));
    }

    /** @param problem null when all went well */
    public void finished(long id, Status status, Problem problem) {
        update(id, "status = :status, finished_at = now(), problem_code = nullif(:code, ''), problem = nullif(:message, '')", Map.of("status", status.name(),
                "code", problem == null ? "" : problem.code(), "message", problem == null ? "" : problem.message()));
    }

    /** After a restart nobody works on the one that was running. */
    public int failInterrupted(Problem problem) {
        return db.sql("UPDATE analysis SET status = 'FAILED', finished_at = now(), changed_at = now(), problem_code = ?, problem = ? WHERE status = 'RUNNING'")
                .params(problem.code(), problem.message()).update();
    }

    private void update(long id, String set, Map<String, Object> values) {
        db.sql("UPDATE analysis SET " + set + ", changed_at = now() WHERE id = :id").params(values).param("id", id).update();
    }

    private String json(List<RuleResult> byRule) {
        return JsonText.of(mapper, byRule);
    }

    private Analysis analysis(ResultSet rs, int row) throws SQLException {
        String problem = rs.getString("problem_code");
        try {
            return new Analysis(rs.getLong("id"), Scope.valueOf(rs.getString("scope")), Status.valueOf(rs.getString("status")),
                    rs.getObject("from_day", LocalDate.class), time(rs, "data_from"), time(rs, "data_until"), rs.getObject("new_records", Long.class),
                    rs.getObject("workers", Integer.class), rs.getLong("tail_records"), rs.getInt("days_done"), rs.getInt("days_total"),
                    mapper.readValue(rs.getString("by_rule"), RESULTS), problem == null ? null : new Problem(problem, rs.getString("problem")),
                    rs.getString("created_by"), time(rs, "created_at"), time(rs, "started_at"), time(rs, "finished_at"), time(rs, "changed_at"));
        } catch (JsonProcessingException e) {
            throw new SQLException("Cannot read analysis.by_rule", e);
        }
    }

    private static Instant time(ResultSet rs, String column) throws SQLException {
        OffsetDateTime at = rs.getObject(column, OffsetDateTime.class);
        return at == null ? null : at.toInstant();
    }
}
