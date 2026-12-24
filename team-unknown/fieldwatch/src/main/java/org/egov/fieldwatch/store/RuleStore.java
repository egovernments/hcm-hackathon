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
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.JsonText;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/**
 * Every version of every rule. The database refuses to delete one or to change its content.
 * A version belongs to the defaults, to a state or to one campaign. This campaign sees its own versions, its state's and the defaults,
 * and runs the closest of them: its own, else its state's, else the default. So every campaign starts with the default rules, and a
 * change made in one campaign never reaches another.
 */
@Slf4j
@Repository
public class RuleStore {
    private static final String CURRENT = "status IN ('ACTIVE','PAUSED')";
    private static final String FILE_USER = "engine";
    /** The places this campaign sees. */
    private static final String SEEN = "((tenant = '' AND campaign = '') OR (tenant = :tenant AND campaign IN ('', :campaign)))";
    /** The closest place first. */
    private static final String CLOSEST = "(CASE WHEN campaign <> '' THEN 0 WHEN tenant <> '' THEN 1 ELSE 2 END)";

    /** Where a version belongs. Empty tenant and campaign: the defaults. Empty campaign: the state's own. */
    public record Place(String tenant, String campaign) {
        public static final Place DEFAULTS = new Place("", "");
    }

    private final JdbcClient db;
    private final ObjectMapper mapper;
    private final ObjectReader rules;
    private final String tenant;
    private final String campaign;

    RuleStore(JdbcClient db, ObjectMapper mapper, FieldWatchProperties properties) {
        this.db = db;
        this.mapper = mapper;
        this.tenant = properties.tenant() == null ? "" : properties.tenant();
        this.campaign = properties.campaign() == null ? "" : properties.campaign();
        this.rules = mapper.readerFor(Rule.class).without(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES); // versions from before the signals
    }

    /**
     * Adds the rules that the store does not know, and those with a higher version. In every other case the store decides.
     *
     * @param reason where they come from: rules.yaml, or the state's MDMS
     */
    @Transactional
    public void seed(List<Rule> given, String reason, Place place) {
        for (Rule rule : given) {
            lock(rule.id());
            int newest = newest(rule.id());
            if (rule.version() <= newest) {
                boolean savedByUser = !FILE_USER.equals(find(rule.id(), newest).map(RuleVersion::createdBy).orElse(FILE_USER));
                if (savedByUser || rule.version() < newest) log.info("{}: version {} is stored, so version {} is not used", rule.id(), newest, rule.version());
                continue;
            }
            replaceCurrent(rule.id(), place);
            insert(RuleVersion.builder().rule(rule).status(rule.enabled() ? Status.ACTIVE : Status.PAUSED).proposedBy(ProposedBy.PERSON)
                    .reason(reason).createdBy(FILE_USER).build(), place);
        }
    }

    /** The default rules, which every campaign starts with. */
    public void seed(List<Rule> fromFile) {
        seed(fromFile, "From the rules file", Place.DEFAULTS);
    }

    /** This state's own rules. */
    public void seedForState(List<Rule> rules, String reason) {
        seed(rules, reason, new Place(tenant, ""));
    }

    /** The rules that run now in this campaign: of each rule the closest current version, if it is switched on. */
    public List<Rule> active() {
        return currentAll().stream().filter(v -> v.status() == Status.ACTIVE).map(RuleVersion::rule).toList();
    }

    /** Of each rule the version that this campaign runs or has switched off. */
    public List<RuleVersion> currentAll() {
        return db.sql("SELECT DISTINCT ON (rule_id) * FROM rule_version WHERE " + CURRENT + " AND " + SEEN + " ORDER BY rule_id, " + CLOSEST)
                .param("tenant", tenant).param("campaign", campaign).query(this::version).list();
    }

    /** What this campaign sees, by rule, newest version first. Other campaigns' and states' versions are left out. */
    public List<RuleVersion> all() {
        return db.sql("SELECT * FROM rule_version WHERE " + SEEN + " ORDER BY rule_id, version DESC")
                .param("tenant", tenant).param("campaign", campaign).query(this::version).list();
    }

    /** Only a version this campaign sees. */
    public Optional<RuleVersion> find(String id, int version) {
        return db.sql("SELECT * FROM rule_version WHERE rule_id = :id AND version = :version AND " + SEEN)
                .param("id", id).param("version", version).param("tenant", tenant).param("campaign", campaign).query(this::version).optional();
    }

    public Optional<RuleVersion> current(String id) {
        return db.sql("SELECT * FROM rule_version WHERE rule_id = :id AND " + CURRENT + " AND " + SEEN + " ORDER BY " + CLOSEST + " LIMIT 1")
                .param("id", id).param("tenant", tenant).param("campaign", campaign).query(this::version).optional();
    }

    /** Whether the version belongs to this campaign itself, so deciding about it changes nothing anywhere else. */
    public boolean isThisCampaigns(String id, int version) {
        return db.sql("SELECT count(*) FROM rule_version WHERE rule_id = ? AND version = ? AND tenant = ? AND campaign = ?")
                .params(id, version, tenant, campaign).query(Integer.class).single() == 1;
    }

    /** This campaign's place. */
    public Place place() {
        return new Place(tenant, campaign);
    }

    /** Holds back other changes of this rule until the transaction ends. */
    public void lock(String id) {
        db.sql("SELECT pg_advisory_xact_lock(hashtext('fieldwatch.rule'), hashtext(?))").param(id).query((rs, n) -> true).single();
    }

    /** Saves a draft under the next free version. */
    @Transactional
    public RuleVersion addDraft(RuleVersion draft) {
        Rule rule = draft.rule().toBuilder().version(newest(draft.rule().id()) + 1).enabled(true).build();
        insert(draft.toBuilder().rule(rule).status(Status.DRAFT).build(), place());
        return find(rule.id(), rule.version()).orElseThrow();
    }

    /**
     * Gives a version its new status, in this campaign only. One that becomes the current version replaces this campaign's one before it.
     * A version of the defaults or of the state is not changed: this campaign gets a copy of it with the new status.
     */
    @Transactional
    public RuleVersion decide(RuleVersion version, Status status, String user, String note) {
        String id = version.rule().id();
        if (status.isCurrent()) replaceCurrent(id, place());
        if (!isThisCampaigns(id, version.rule().version())) {
            Rule copy = version.rule().toBuilder().version(newest(id) + 1).build();
            insert(RuleVersion.builder().rule(copy).status(status).proposedBy(ProposedBy.PERSON).basedOn(version.rule().version())
                    .reason("For this campaign only: " + note).createdBy(user).build(), place());
            db.sql("UPDATE rule_version SET decided_by = ?, decided_at = now(), decision_note = ? WHERE rule_id = ? AND version = ?")
                    .params(user, note, id, copy.version()).update();
            return find(id, copy.version()).orElseThrow();
        }
        db.sql("UPDATE rule_version SET status = ?, decided_by = ?, decided_at = now(), decision_note = ? WHERE rule_id = ? AND version = ?")
                .params(status.name(), user, note, id, version.rule().version()).update();
        return find(id, version.rule().version()).orElseThrow();
    }

    private void replaceCurrent(String id, Place place) {
        db.sql("UPDATE rule_version SET status = 'REPLACED' WHERE rule_id = ? AND tenant = ? AND campaign = ? AND " + CURRENT)
                .params(id, place.tenant(), place.campaign()).update();
    }

    private int newest(String id) {
        return db.sql("SELECT coalesce(max(version), 0) FROM rule_version WHERE rule_id = ?").param(id).query(Integer.class).single();
    }

    private void insert(RuleVersion v, Place place) {
        db.sql("""
                INSERT INTO rule_version (rule_id, version, body, status, proposed_by, based_on, reason, created_by, tenant, campaign)
                VALUES (:id, :version, :body::jsonb, :status, :by, :basedOn, :reason, :user, :tenant, :campaign)""")
                .param("tenant", place.tenant()).param("campaign", place.campaign())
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
