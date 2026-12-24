package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.sql.Types;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.egov.fieldwatch.api.RuleService;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleVersion.ProposedBy;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.JsonText;
import org.egov.fieldwatch.store.FlagScope;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** One campaign's own memory: its analyses, suggestions and decisions. Every read and write is for the campaign the engine runs. */
@Repository
public class RuleSuggestions {
    /**
     * @param condition which condition of the rule changes, counted from 0
     * @param evidence  counts of the decisions it was learned from, for the whole state and each area. Null for a new rule
     * @param inAreas   the areas the manager chose. Empty: every area
     * @param learnedFrom  for source EARLIER: the campaign of this state and kind that learned it. Else empty
     * @param campaignType the kind of campaign it was learned in
     */
    public record Suggestion(long id, String ruleId, String kind, Rule rule, Integer limitNow, int limitValue,
                             List<RuleOptions.Limit> options, String reason, String source, String status, String decidedBy,
                             Instant decidedAt, String note, int condition, RuleOptions.Evidence evidence, List<String> inAreas,
                             String learnedFrom, String campaignType) {
        public Suggestion(long id, String ruleId, String kind, Rule rule, Integer limitNow, int limitValue, List<RuleOptions.Limit> options,
                          String reason, String source, String status, String decidedBy, Instant decidedAt, String note, int condition,
                          RuleOptions.Evidence evidence, List<String> inAreas) {
            this(id, ruleId, kind, rule, limitNow, limitValue, options, reason, source, status, decidedBy, decidedAt, note, condition, evidence, inAreas,
                    null, "");
        }

        /** Learned in an earlier campaign of the same kind, and offered to this one. */
        public boolean isEarlier() {
            return EARLIER.equals(source);
        }
    }

    /** The source of a suggestion that an earlier campaign learned. */
    public static final String EARLIER = "EARLIER";

    /** What an earlier campaign learned, offered to this one. */
    record Offer(RuleMemory.Learned learned, String kind, Rule rule, Integer limitNow, List<RuleOptions.Limit> options, String reason) {}

    /** brief is the exact text the AI was given. problem says why there was no AI answer, or what could not be read. */
    public record Run(long id, String status, Instant startedAt, Instant finishedAt, int days, int workerDays, int suggested,
                      List<RuleOptions.Duplicate> duplicates, String source, String brief, String problem) {}

    record Outcome(List<Draft> drafts, List<RuleOptions.Duplicate> duplicates, String source, String brief, String problem) {}

    /** source says who wrote the reason. */
    record Draft(RuleOptions.Option option, Rule rule, int limit, String reason, String source) {}

    private final JdbcClient db;
    private final ObjectMapper mapper;
    private final RuleMemory memory;
    private final RuleService rules;
    private final String tenant;
    private final String campaign;

    RuleSuggestions(JdbcClient db, ObjectMapper mapper, RuleMemory memory, RuleService rules, FieldWatchProperties properties) {
        this.db = db;
        this.mapper = mapper;
        this.memory = memory;
        this.rules = rules;
        this.tenant = properties.tenant();
        this.campaign = properties.campaign();
    }

    public List<Suggestion> all() {
        return db.sql("SELECT * FROM rule_suggestion WHERE tenant = ? AND campaign = ? ORDER BY id").params(tenant, campaign)
                .query((rs, n) -> new Suggestion(rs.getLong("id"), rs.getString("rule_id"), rs.getString("kind"),
                read(rs.getString("rule"), new TypeReference<Rule>() {}), (Integer) rs.getObject("limit_now"),
                rs.getInt("limit_value"), read(rs.getString("options"), new TypeReference<List<RuleOptions.Limit>>() {}), rs.getString("reason"),
                rs.getString("source"), rs.getString("status"), rs.getString("decided_by"), instant(rs.getObject("decided_at", OffsetDateTime.class)),
                rs.getString("note"), rs.getInt("condition"), evidence(rs.getString("evidence")),
                read(rs.getString("in_areas"), new TypeReference<List<String>>() {}), rs.getString("learned_from"), rs.getString("campaign_type"))).list();
    }

    public Optional<Run> lastRun() {
        return db.sql("SELECT * FROM rule_learning_run WHERE tenant = ? AND campaign = ? ORDER BY id DESC LIMIT 1").params(tenant, campaign)
                .query((rs, n) -> new Run(rs.getLong("id"), rs.getString("status"), instant(rs.getObject("started_at", OffsetDateTime.class)),
                        instant(rs.getObject("finished_at", OffsetDateTime.class)), rs.getInt("days"), rs.getInt("worker_days"), rs.getInt("suggested"),
                        read(rs.getString("duplicates"), new TypeReference<List<RuleOptions.Duplicate>>() {}), rs.getString("source"),
                        rs.getString("brief"), rs.getString("problem"))).optional();
    }

    /** What supervisors decided about this campaign's flags, and who decided. The engine only counts who; it never leaves this class's caller. */
    List<RuleOptions.PastFlag> flags() {
        return db.sql("SELECT f.rule_id, f.worker_ref, f.day, f.measured, f.status, " + FlagScope.DISMISSAL_REASON + " AS reason, f.area_path, "
                + DECIDED_BY + " AS decided_by, f.condition_values FROM flag f WHERE f.campaign = ? AND f.tenant = ?").params(campaign, tenant)
                .query((rs, n) -> new RuleOptions.PastFlag(rs.getString(1), rs.getString(2),
                rs.getObject(3, LocalDate.class), rs.getBigDecimal(4), switch (rs.getString(5)) {
                    case "VALIDATED", "ACTION", "CLOSED" -> Boolean.TRUE;
                    case "DISMISSED" -> Boolean.FALSE;
                    default -> null;
                }, rs.getString(6), rs.getString(7), rs.getString(8),
                read(rs.getString(9), new TypeReference<Map<String, BigDecimal>>() {}))).list();
    }

    /** The person who last confirmed or dismissed the flag. */
    private static final String DECIDED_BY =
            "(SELECT e.actor FROM flag_event e WHERE e.flag_id = f.id AND e.to_status IN ('VALIDATED', 'DISMISSED') ORDER BY e.id DESC LIMIT 1)";

    /** Empty when an analysis of this campaign is already running. */
    Optional<Long> start(String user, Instant now) {
        try {
            return Optional.of(db.sql("INSERT INTO rule_learning_run (tenant, campaign, status, started_by, started_at) VALUES (?, ?, 'RUNNING', ?, ?) RETURNING id")
                    .params(tenant, campaign, user, now.atOffset(ZoneOffset.UTC)).query(Long.class).single());
        } catch (DuplicateKeyException e) {
            return Optional.empty();
        }
    }

    void counted(long run, int days, int workerDays) {
        db.sql("UPDATE rule_learning_run SET days = ?, worker_days = ? WHERE id = ?").params(days, workerDays, run).update();
    }

    /** Undecided suggestions of an earlier analysis are replaced. Decided ones stay. */
    @Transactional
    void finish(long run, Outcome outcome, Instant now) {
        OffsetDateTime at = now.atOffset(ZoneOffset.UTC);
        db.sql("DELETE FROM rule_suggestion WHERE tenant = ? AND campaign = ? AND status = 'PENDING'").params(tenant, campaign).update();
        int saved = 0;
        for (Draft d : outcome.drafts()) {
            // Decided while the analysis was running: the decision stands.
            saved += db.sql("""
                    INSERT INTO rule_suggestion (tenant, campaign, rule_id, kind, rule, limit_now, limit_value, options, reason, source, created_at,
                                                 condition, evidence)
                    SELECT :tenant, :campaign, :id, :kind, :rule::jsonb, :now, :limit, :options::jsonb, :reason, :source, :at, :condition,
                           :evidence::jsonb
                    WHERE NOT EXISTS (SELECT 1 FROM rule_suggestion WHERE tenant = :tenant AND campaign = :campaign AND rule_id = :id)""")
                    .param("tenant", tenant).param("campaign", campaign).param("id", d.rule().id()).param("kind", d.option().kind().name())
                    .param("rule", JsonText.of(mapper, d.rule())).param("now", d.option().limitNow(), Types.INTEGER).param("limit", d.limit())
                    .param("options", JsonText.of(mapper, d.option().limits())).param("reason", d.reason()).param("source", d.source()).param("at", at)
                    .param("condition", d.option().condition())
                    .param("evidence", d.option().evidence() == null ? "{}" : JsonText.of(mapper, d.option().evidence())).update();
        }
        db.sql("""
                UPDATE rule_learning_run SET status = 'DONE', finished_at = :at, suggested = :n, duplicates = :dup::jsonb, source = :source,
                       brief = :brief, problem = :problem WHERE id = :id""")
                .param("at", at).param("n", saved).param("dup", JsonText.of(mapper, outcome.duplicates())).param("source", outcome.source())
                .param("brief", outcome.brief()).param("problem", outcome.problem()).param("id", run).update();
    }

    /** Offers what an earlier campaign learned, unless this campaign has a suggestion for that rule already. True when it was added. */
    boolean offer(Offer o, Instant now) {
        RuleMemory.Learned m = o.learned();
        return db.sql("""
                INSERT INTO rule_suggestion (tenant, campaign, rule_id, kind, rule, limit_now, limit_value, options, reason, source, created_at,
                                             condition, evidence, learned_from, campaign_type)
                SELECT :tenant, :campaign, :id, :kind, :rule::jsonb, :now, :limit, :options::jsonb, :reason, 'EARLIER', :at, :condition,
                       :evidence::jsonb, :from, :type
                WHERE NOT EXISTS (SELECT 1 FROM rule_suggestion WHERE tenant = :tenant AND campaign = :campaign AND rule_id = :id)""")
                .param("tenant", tenant).param("campaign", campaign).param("id", o.rule().id()).param("kind", o.kind())
                .param("rule", JsonText.of(mapper, o.rule())).param("now", o.limitNow(), Types.INTEGER).param("limit", m.limitValue())
                .param("options", JsonText.of(mapper, o.options())).param("reason", o.reason()).param("at", now.atOffset(ZoneOffset.UTC))
                .param("condition", m.condition()).param("evidence", m.evidence() == null ? "{}" : JsonText.of(mapper, m.evidence()))
                .param("from", m.learnedFrom()).param("type", m.campaignType()).update() == 1;
    }

    void fail(long run, String problem, Instant now) {
        db.sql("UPDATE rule_learning_run SET status = 'FAILED', finished_at = ?, problem = ? WHERE id = ?")
                .params(now.atOffset(ZoneOffset.UTC), problem, run).update();
    }

    /** An analysis that was running when the engine stopped will never finish. */
    void failUnfinished(Instant now) {
        db.sql("UPDATE rule_learning_run SET status = 'FAILED', finished_at = ?, problem = 'The engine was restarted' WHERE tenant = ? AND campaign = ? AND status = 'RUNNING'")
                .params(now.atOffset(ZoneOffset.UTC), tenant, campaign).update();
    }

    /**
     * An accepted rule is saved as a draft of this campaign, proposed by AI, and runs once a person switches it on. Only this campaign gets it.
     * The decision also goes to the memory that campaigns of the state share, so later campaigns of the same kind are offered it. False when
     * somebody decided first.
     */
    @Transactional
    boolean decide(Suggestion s, boolean accept, Rule rule, int limit, List<String> areas, String user, Instant now, String note) {
        boolean first = db.sql("""
                UPDATE rule_suggestion SET status = :status, rule = :rule::jsonb, limit_value = :limit, in_areas = :areas::jsonb, decided_by = :user,
                       decided_at = :at, note = :note
                WHERE id = :id AND tenant = :tenant AND campaign = :campaign AND status = 'PENDING'""")
                .param("status", accept ? "ACCEPTED" : "REJECTED").param("rule", JsonText.of(mapper, rule)).param("limit", limit)
                .param("areas", JsonText.of(mapper, areas)).param("user", user)
                .param("at", now.atOffset(ZoneOffset.UTC)).param("note", note).param("id", s.id()).param("tenant", tenant).param("campaign", campaign).update() == 1;
        if (!first) return false;
        Integer basedOn = s.kind().equals(RuleOptions.Kind.CHANGE_LIMIT.name()) ? rule.version() : null;
        Rule saved = accept ? rules.draft(rule, basedOn, s.reason(), user, ProposedBy.AI).rule() : rule;
        memory.remember(new RuleMemory.Decided(saved, s.condition(), limit, accept, s.options(), s.evidence(), areas, s.reason()), now);
        return true;
    }

    private RuleOptions.Evidence evidence(String json) {
        return json == null || json.equals("{}") ? null : read(json, new TypeReference<RuleOptions.Evidence>() {});
    }

    private static Instant instant(OffsetDateTime time) {
        return time == null ? null : time.toInstant();
    }

    private <T> T read(String text, TypeReference<T> type) {
        try {
            return mapper.readValue(text, type);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
