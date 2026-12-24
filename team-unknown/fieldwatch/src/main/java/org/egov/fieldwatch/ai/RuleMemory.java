package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.JsonText;
import org.egov.fieldwatch.engine.CampaignType;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * The memory that campaigns of one state share: which rule was accepted or rejected, with which limit, in which campaign and in which kind
 * of campaign, with the counts it was learned from. Counts are those the manager saw: by area, never by worker. Names, notes and the brief
 * stay in the campaign's own tables, see {@link RuleSuggestions}. Nothing here changes a rule: a later campaign of the same kind is offered it.
 */
@Repository
public class RuleMemory {
    /** A schema name we made ourselves, never anything else: it is written into the SQL. */
    private static final Pattern SCHEMA = Pattern.compile("[a-z_][a-z0-9_]{0,62}");

    /**
     * @param condition which condition of the rule the limit is for, counted from 0
     * @param inAreas   where the manager used it. Empty: every area
     */
    public record Learned(String learnedFrom, Rule rule, int condition, int limitValue, boolean accepted, Instant decidedAt, String campaignType,
                          List<RuleOptions.Limit> options, RuleOptions.Evidence evidence, List<String> inAreas, String reason) {
        public Learned(String learnedFrom, Rule rule, int condition, int limitValue, boolean accepted, Instant decidedAt) {
            this(learnedFrom, rule, condition, limitValue, accepted, decidedAt, "", List.of(), null, List.of(), null);
        }
    }

    /** What was decided, as the manager saw it. */
    record Decided(Rule rule, int condition, int limit, boolean accepted, List<RuleOptions.Limit> options, RuleOptions.Evidence evidence,
                   List<String> inAreas, String reason) {}

    private final JdbcClient db;
    private final ObjectMapper mapper;
    private final FieldWatchProperties properties;
    private final CampaignType type;
    private final String table;

    RuleMemory(JdbcClient db, ObjectMapper mapper, FieldWatchProperties properties, CampaignType type,
               @Value("${fieldwatch.learning.memory-schema:}") String schema) {
        this.db = db;
        this.mapper = mapper;
        this.properties = properties;
        this.type = type;
        String shared = schema == null ? "" : schema.strip();
        if (!shared.isEmpty() && !SCHEMA.matcher(shared).matches()) {
            throw new IllegalArgumentException("FIELDWATCH_LEARNING_MEMORY_SCHEMA must be a plain schema name");
        }
        this.table = shared.isEmpty() ? "rule_memory" : shared + ".rule_memory";
    }

    /** This campaign's kind. */
    public String campaignType() {
        return type.get();
    }

    /** Empty while HCM's database cannot say. */
    public Optional<String> campaignTypeIfKnown() {
        return type.find();
    }

    /** What other campaigns of this state decided, newest first. Never this campaign's own, so its rules cannot change while it runs. */
    public List<Learned> fromOtherCampaigns() {
        return db.sql("SELECT * FROM " + table + " WHERE tenant = ? AND learned_from <> ? ORDER BY id DESC").params(properties.tenant(), properties.campaign())
                .query((rs, n) -> new Learned(rs.getString("learned_from"), read(rs.getString("rule"), new TypeReference<Rule>() {}), rs.getInt("condition"),
                        rs.getInt("limit_value"), rs.getBoolean("accepted"), rs.getObject("decided_at", OffsetDateTime.class).toInstant(),
                        rs.getString("campaign_type"), read(rs.getString("options"), new TypeReference<List<RuleOptions.Limit>>() {}),
                        evidence(rs.getString("evidence")), read(rs.getString("in_areas"), new TypeReference<List<String>>() {}), rs.getString("reason")))
                .list();
    }

    /** What other campaigns of this state and of this kind decided, newest first. */
    public List<Learned> fromOtherCampaignsOfThisKind() {
        String kind = campaignType();
        return fromOtherCampaigns().stream().filter(m -> kind.equals(m.campaignType())).toList();
    }

    void remember(Decided d, Instant now) {
        db.sql("INSERT INTO " + table + " (tenant, learned_from, rule_id, rule, condition, limit_value, accepted, decided_at, campaign_type, options, evidence, "
                + "in_areas, reason) VALUES (?, ?, ?, ?::jsonb, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb, ?)")
                .params(properties.tenant(), properties.campaign(), d.rule().id(), JsonText.of(mapper, d.rule()), d.condition(), d.limit(), d.accepted(),
                        now.atOffset(ZoneOffset.UTC), campaignType(), JsonText.of(mapper, d.options() == null ? List.of() : d.options()),
                        d.evidence() == null ? "{}" : JsonText.of(mapper, d.evidence()), JsonText.of(mapper, d.inAreas()), d.reason())
                .update();
    }

    private RuleOptions.Evidence evidence(String json) {
        return json == null || json.equals("{}") ? null : read(json, new TypeReference<RuleOptions.Evidence>() {});
    }

    private <T> T read(String json, TypeReference<T> kind) {
        try {
            return mapper.readValue(json, kind);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
