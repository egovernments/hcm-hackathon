package org.egov.fieldwatch.store;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** The engine's side of the flag store: rules, new flags, fresh evidence, queued alerts. */
@Repository
public class FindingStore {
    private final JdbcClient db;
    private final ObjectMapper mapper;
    private final FieldWatchProperties properties;

    FindingStore(JdbcClient db, ObjectMapper mapper, FieldWatchProperties properties) {
        this.db = db;
        this.mapper = mapper;
        this.properties = properties;
    }

    public void saveRules(List<Rule> rules) {
        for (Rule r : rules) {
            db.sql("INSERT INTO rule_version (rule_id, version, body) VALUES (?, ?, ?::jsonb) ON CONFLICT DO NOTHING")
                    .params(r.id(), r.version(), json(r)).update();
        }
    }

    /** Returns true for a new flag. A known fingerprint only gets fresh evidence, so a re-run never duplicates. */
    @Transactional
    public boolean save(Finding f, Instant now) {
        String severity = f.rule().severity();
        Instant ackDue = switch (severity) {
            case "high" -> now.plus(Duration.ofMinutes(30));
            case "medium" -> now.plus(Duration.ofHours(4));
            default -> null;
        };
        Instant closeDue = switch (severity) {
            case "high" -> now.plus(Duration.ofHours(4));
            case "medium" -> now.atZone(properties.timezone()).toLocalDate().plusDays(2)
                    .atStartOfDay(properties.timezone()).toInstant();
            default -> null;
        };
        Long id = db.sql("""
                INSERT INTO flag (fingerprint, rule_id, rule_version, severity, campaign, worker_ref, area_path, day,
                                  measured, threshold, evidence, event_at, detected_at, ack_due_at, close_due_at)
                VALUES (:fp, :rule, :version, :severity, :campaign, :worker, :area, :day,
                        :measured, :threshold, :evidence::jsonb, :event, :now, :ack::timestamptz, :close::timestamptz)
                ON CONFLICT (fingerprint) DO NOTHING RETURNING id""")
                .param("fp", f.fingerprint()).param("rule", f.rule().id()).param("version", f.rule().version())
                .param("severity", severity).param("campaign", f.campaign()).param("worker", f.workerRef())
                .param("area", f.areaPath()).param("day", f.day()).param("measured", f.measured())
                .param("threshold", f.threshold()).param("evidence", json(f.evidence())).param("event", at(f.eventAt()))
                .param("now", at(now)).param("ack", at(ackDue)).param("close", at(closeDue))
                .query(Long.class).optional().orElse(null);
        if (id == null) {
            db.sql("UPDATE flag SET measured = ?, evidence = ?::jsonb WHERE fingerprint = ? AND rule_version = ?")
                    .params(f.measured(), json(f.evidence()), f.fingerprint(), f.rule().version()).update();
            return false;
        }
        db.sql("INSERT INTO flag_event (flag_id, actor, action, to_status, at) VALUES (?, 'engine', 'RAISED', 'NEW', ?)")
                .params(id, at(now)).update();
        db.sql("""
                INSERT INTO outbox (flag_id, level, recipient, next_try_at)
                SELECT :id, 1, email, :now FROM assignment WHERE level = 1 AND starts_with(:area, area_path)
                ON CONFLICT DO NOTHING""")
                .param("id", id).param("now", at(now)).param("area", f.areaPath()).update();
        return true;
    }

    static OffsetDateTime at(Instant t) {
        return t == null ? null : t.atOffset(ZoneOffset.UTC);
    }

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
