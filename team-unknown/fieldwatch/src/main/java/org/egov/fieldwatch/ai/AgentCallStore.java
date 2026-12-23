package org.egov.fieldwatch.ai;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Repository;

/**
 * Keeps the record of calls to the AI agent, and removes what was sent to the AI once it is older than FIELDWATCH_AGENT_KEEP.
 * Every row belongs to this engine's tenant.
 */
@Repository
class AgentCallStore implements AgentCalls {
    private static final Logger log = LoggerFactory.getLogger(AgentCallStore.class);

    private final JdbcClient db;
    private final FieldWatchProperties properties;
    private final AgentProperties agent;

    AgentCallStore(JdbcClient db, FieldWatchProperties properties, AgentProperties agent) {
        this.db = db;
        this.properties = properties;
        this.agent = agent;
    }

    /** A record that cannot be written never stops the AI work: it is only logged. */
    @Override
    public void record(Call c) {
        try {
            db.sql("""
                    INSERT INTO ai_call (tenant, job, outcome, status, tries, request_bytes, answer_bytes, model, input_tokens, output_tokens, started_at, millis)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""")
                    .params(Arrays.asList(properties.tenant(), c.job(), c.outcome(), c.status(), c.tries(), c.requestBytes(), c.answerBytes(), c.model(),
                            c.inputTokens(), c.outputTokens(), c.startedAt().atOffset(ZoneOffset.UTC), c.millis())).update();
        } catch (RuntimeException e) {
            log.warn("The call to the AI agent was not recorded: {}", NestedExceptionUtils.getMostSpecificCause(e).getClass().getSimpleName());
        }
    }

    /** Once a day. Real time, because these rows are written with real time. */
    @Scheduled(cron = "${fieldwatch.agent.cleanup-cron}")
    void cleanUp() {
        Instant before = Instant.now().minus(agent.keep());
        String tenant = properties.tenant();
        int calls = db.sql("DELETE FROM ai_call WHERE tenant = ? AND started_at < ?").params(tenant, at(before)).update();
        int orders = db.sql("DELETE FROM flag_order WHERE tenant = ? AND assessed_at < ?").params(tenant, at(before)).update();
        int advice = db.sql("DELETE FROM day_advice_run WHERE tenant = ? AND created_at < ?").params(tenant, at(before)).update();
        // A learning run stays, with its decisions. Only what was sent to the AI goes.
        int briefs = db.sql("UPDATE rule_learning_run SET brief = NULL WHERE tenant = ? AND started_at < ? AND brief IS NOT NULL")
                .params(tenant, at(before)).update();
        log.info("AI clean-up: {} calls, {} flag orders, {} days of advice and {} briefs older than {} removed", calls, orders, advice, briefs, agent.keep());
    }

    private static Object at(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
