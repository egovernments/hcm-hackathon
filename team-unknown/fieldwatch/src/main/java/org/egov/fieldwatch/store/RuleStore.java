package org.egov.fieldwatch.store;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleVersion;
import org.egov.fieldwatch.checks.RuleVersion.ProposedBy;
import org.egov.fieldwatch.checks.RuleVersion.Status;
import org.egov.fieldwatch.config.JsonText;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** Every version of every rule. The database refuses to delete one or to change its content. */
@Slf4j
@Repository
public class RuleStore {
    private static final String CURRENT = "status IN ('ACTIVE','PAUSED')";
    private static final String FILE_USER = "engine";

    private final JdbcClient db;
    private final ObjectMapper mapper;
    private final ObjectReader rules;

    RuleStore(JdbcClient db, ObjectMapper mapper) {
        this.db = db;
        this.mapper = mapper;
        this.rules = mapper.readerFor(Rule.class).without(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES); // versions from before the signals
    }

    /**
     * Adds the rules that the store does not know, and those with a higher version. In every other case the store decides.
     *
     * @param reason where they come from: rules.yaml, or the state's MDMS
     */
    @Transactional
    public void seed(List<Rule> given, String reason) {
        for (Rule rule : given) {
            lock(rule.id());
            int newest = newest(rule.id());
            if (rule.version() <= newest) {
                boolean savedByUser = !FILE_USER.equals(find(rule.id(), newest).orElseThrow().createdBy());
                if (savedByUser || rule.version() < newest) log.info("{}: version {} is stored, so version {} is not used", rule.id(), newest, rule.version());
                continue;
            }
            replaceCurrent(rule.id());
            insert(RuleVersion.builder().rule(rule).status(rule.enabled() ? Status.ACTIVE : Status.PAUSED).proposedBy(ProposedBy.PERSON)
                    .reason(reason).createdBy(FILE_USER).build());
        }
    }

    public void seed(List<Rule> fromFile) {
        seed(fromFile, "From the rules file");
    }

    /** The rules that run now. */
    public List<Rule> active() {
        return db.sql("SELECT * FROM rule_version WHERE status = 'ACTIVE' ORDER BY rule_id").query(this::version).list().stream()
                .map(RuleVersion::rule).toList();
    }

    /** By rule, newest version first. */
    public List<RuleVersion> all() {
        return db.sql("SELECT * FROM rule_version ORDER BY rule_id, version DESC").query(this::version).list();
    }

    public Optional<RuleVersion> find(String id, int version) {
        return db.sql("SELECT * FROM rule_version WHERE rule_id = ? AND version = ?").params(id, version).query(this::version).optional();
    }

    public Optional<RuleVersion> current(String id) {
        return db.sql("SELECT * FROM rule_version WHERE rule_id = ? AND " + CURRENT).param(id).query(this::version).optional();
    }

    /** Holds back other changes of this rule until the transaction ends. */
    public void lock(String id) {
        db.sql("SELECT pg_advisory_xact_lock(hashtext('fieldwatch.rule'), hashtext(?))").param(id).query((rs, n) -> true).single();
    }

    /** Saves a draft under the next free version. */
    @Transactional
    public RuleVersion addDraft(RuleVersion draft) {
        Rule rule = draft.rule().toBuilder().version(newest(draft.rule().id()) + 1).enabled(true).build();
        insert(draft.toBuilder().rule(rule).status(Status.DRAFT).build());
        return find(rule.id(), rule.version()).orElseThrow();
    }

    /** Gives a version its new status. One that becomes the current version replaces the one before it. */
    @Transactional
    public RuleVersion decide(RuleVersion version, Status status, String user, String note) {
        if (status.isCurrent()) replaceCurrent(version.rule().id());
        db.sql("UPDATE rule_version SET status = ?, decided_by = ?, decided_at = now(), decision_note = ? WHERE rule_id = ? AND version = ?")
                .params(status.name(), user, note, version.rule().id(), version.rule().version()).update();
        return find(version.rule().id(), version.rule().version()).orElseThrow();
    }

    private void replaceCurrent(String id) {
        db.sql("UPDATE rule_version SET status = 'REPLACED' WHERE rule_id = ? AND " + CURRENT).param(id).update();
    }

    private int newest(String id) {
        return db.sql("SELECT coalesce(max(version), 0) FROM rule_version WHERE rule_id = ?").param(id).query(Integer.class).single();
    }

    private void insert(RuleVersion v) {
        db.sql("""
                INSERT INTO rule_version (rule_id, version, body, status, proposed_by, based_on, reason, created_by)
                VALUES (:id, :version, :body::jsonb, :status, :by, :basedOn, :reason, :user)""")
                .param("id", v.rule().id()).param("version", v.rule().version()).param("body", JsonText.of(mapper, v.rule()))
                .param("status", v.status().name()).param("by", v.proposedBy().name()).param("basedOn", v.basedOn())
                .param("reason", v.reason()).param("user", v.createdBy()).update();
    }

    private RuleVersion version(ResultSet rs, int row) throws SQLException {
        Status status = Status.valueOf(rs.getString("status"));
        Rule rule;
        try {
            rule = rules.readValue(rs.getString("body"));
        } catch (JsonProcessingException e) {
            throw new SQLException("Bad rule " + rs.getString("rule_id") + " version " + rs.getInt("version"), e);
        }
        return new RuleVersion(rule.toBuilder().enabled(status == Status.ACTIVE).build(), status, ProposedBy.valueOf(rs.getString("proposed_by")),
                rs.getObject("based_on", Integer.class), rs.getString("reason"), rs.getString("created_by"), time(rs, "created_at"),
                rs.getString("decided_by"), time(rs, "decided_at"), rs.getString("decision_note"));
    }

    private static Instant time(ResultSet rs, String column) throws SQLException {
        OffsetDateTime at = rs.getObject(column, OffsetDateTime.class);
        return at == null ? null : at.toInstant();
    }
}
