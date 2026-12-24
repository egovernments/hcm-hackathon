package org.egov.fieldwatch.api;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.List;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.store.FlagScope;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Flags with the case they are in. Only those that {@link FlagScope} lets the viewer read, as for single flags. */
@Repository
class CaseRepository {
    /** One flag. The case fields are empty for a flag that is in no case, or was taken out of one. */
    record Row(long id, String status, int rowVersion, int level, String severity, String ruleId, String title, String innocentReason, String worker,
               String workerName, String area, LocalDate day, BigDecimal measured, BigDecimal threshold, Instant ackDue, Instant closeDue,
               Long caseId, String kind, LocalDate caseDay, String caseWorker) {
        boolean open() {
            return !Move.FINAL.contains(status);
        }
    }

    private static final String ROWS = """
            SELECT f.id, f.status, f.row_version, f.level, f.severity, f.rule_id, r.body->>'title' AS title, r.body->>'innocent_reason' AS innocent_reason,
                   f.worker_ref, """ + FlagScope.WORKER_NAME + """
             AS worker_name, f.area_path, f.day, f.measured, f.threshold, f.ack_due_at, f.close_due_at,
                   c.id AS case_id, c.kind, c.day AS case_day, c.worker_ref AS case_worker
            FROM flag f""" + FlagScope.WITH_RULE + """
             LEFT JOIN flag_case_item i ON i.flag_id = f.id AND i.taken_out_at IS NULL
            LEFT JOIN flag_case c ON c.id = i.case_id
            WHERE\s""" + FlagScope.READABLE;

    private final JdbcClient db;
    private final FlagScope scope;
    private final String tenant;

    CaseRepository(JdbcClient db, FlagScope scope, FieldWatchProperties properties) {
        this.db = db;
        this.scope = scope;
        this.tenant = properties.tenant();
    }

    private JdbcClient.StatementSpec rows(String where, Viewer viewer) {
        return scope.query(ROWS + where + " ORDER BY f.id", viewer);
    }

    List<Row> open(Viewer viewer) {
        return rows(" AND " + FlagScope.OPEN, viewer).query(CaseRepository::read).list();
    }

    /** Every flag of these cases, also the finished ones. */
    List<Row> ofCases(Collection<Long> ids, Viewer viewer) {
        return ids.isEmpty() ? List.of() : rows(" AND c.id IN (:ids)", viewer).param("ids", ids).query(CaseRepository::read).list();
    }

    /** Holds the case and then its flags, by id as the escalation does, so that two changes at the same time wait and never block each other. */
    List<Row> lock(long caseId, Viewer viewer) {
        db.sql("SELECT id FROM flag_case WHERE id = ? AND tenant = ? FOR UPDATE").params(caseId, tenant).query(Long.class).optional();
        db.sql("SELECT f.id FROM flag f JOIN flag_case_item i ON i.flag_id = f.id WHERE i.case_id = ? AND i.taken_out_at IS NULL ORDER BY f.id FOR UPDATE OF f")
                .param(caseId).query(Long.class).list();
        return ofCases(List.of(caseId), viewer);
    }

    void takeOut(List<Long> flags, String user, Instant at) {
        db.sql("UPDATE flag_case_item SET taken_out_at = :at, taken_out_by = :user WHERE flag_id IN (:ids)")
                .param("at", at.atOffset(ZoneOffset.UTC)).param("user", user).param("ids", flags).update();
    }

    /** After the first decision no flag joins any more. */
    void start(long caseId, Instant at) {
        db.sql("UPDATE flag_case SET started_at = coalesce(started_at, ?) WHERE id = ?").params(at.atOffset(ZoneOffset.UTC), caseId).update();
    }

    private static Row read(ResultSet rs, int n) throws SQLException {
        return new Row(rs.getLong("id"), rs.getString("status"), rs.getInt("row_version"), rs.getInt("level"), rs.getString("severity"),
                rs.getString("rule_id"), rs.getString("title"), rs.getString("innocent_reason"), rs.getString("worker_ref"),
                rs.getString("worker_name"), rs.getString("area_path"), rs.getObject("day", LocalDate.class),
                rs.getBigDecimal("measured"), rs.getBigDecimal("threshold"), time(rs, "ack_due_at"),
                time(rs, "close_due_at"), rs.getObject("case_id", Long.class), rs.getString("kind"), rs.getObject("case_day", LocalDate.class),
                rs.getString("case_worker"));
    }

    private static Instant time(ResultSet rs, String column) throws SQLException {
        OffsetDateTime t = rs.getObject(column, OffsetDateTime.class);
        return t == null ? null : t.toInstant();
    }
}
