package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.JsonText;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * The memory that campaigns of one state share: which rule was accepted or rejected, with which limit, and in which campaign.
 * Counts, reasons, notes, names and the brief stay in the campaign's own tables, see {@link RuleSuggestions}.
 */
@Repository
public class RuleMemory {
    /** @param condition which condition of the rule the limit is for, counted from 0 */
    public record Learned(String learnedFrom, Rule rule, int condition, int limitValue, boolean accepted, Instant decidedAt) {}

    private final JdbcClient db;
    private final ObjectMapper mapper;
    private final FieldWatchProperties properties;

    RuleMemory(JdbcClient db, ObjectMapper mapper, FieldWatchProperties properties) {
        this.db = db;
        this.mapper = mapper;
        this.properties = properties;
    }

    /** What other campaigns of this state decided, newest first. Never this campaign's own, so its rules cannot change while it runs. */
    public List<Learned> fromOtherCampaigns() {
        return db.sql("SELECT * FROM rule_memory WHERE tenant = ? AND learned_from <> ? ORDER BY id DESC").params(properties.tenant(), properties.campaign())
                .query((rs, n) -> new Learned(rs.getString("learned_from"), read(rs.getString("rule")), rs.getInt("condition"), rs.getInt("limit_value"),
                        rs.getBoolean("accepted"), rs.getObject("decided_at", OffsetDateTime.class).toInstant())).list();
    }

    /** @param rule as accepted, with the version of the draft it was saved as */
    void remember(Rule rule, int condition, int limit, boolean accepted, Instant now) {
        db.sql("INSERT INTO rule_memory (tenant, learned_from, rule_id, rule, condition, limit_value, accepted, decided_at) VALUES (?, ?, ?, ?::jsonb, ?, ?, ?, ?)")
                .params(properties.tenant(), properties.campaign(), rule.id(), JsonText.of(mapper, rule), condition, limit, accepted,
                        now.atOffset(ZoneOffset.UTC)).update();
    }

    private Rule read(String json) {
        try {
            return mapper.readValue(json, Rule.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
