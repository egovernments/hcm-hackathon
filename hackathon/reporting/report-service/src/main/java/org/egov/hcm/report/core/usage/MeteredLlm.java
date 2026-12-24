package org.egov.hcm.report.core.usage;

import java.time.Clock;
import java.util.List;
import java.util.UUID;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.port.LlmPort;
import org.egov.hcm.report.port.LlmPort.Attempt;
import org.egov.hcm.report.port.LlmPort.LlmException;
import org.egov.hcm.report.port.LlmPort.Reply;
import org.egov.hcm.report.port.LlmPort.Task;
import org.egov.hcm.report.port.LlmPort.Tool;
import org.egov.hcm.report.port.LlmPort.Usage;
import org.egov.hcm.report.store.LlmCallRepository;
import org.egov.hcm.report.store.LlmCallRepository.Call;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
public class MeteredLlm {

    private static final Logger log = LoggerFactory.getLogger(MeteredLlm.class);

    public record Caller(String tenantId, String contextId, UUID userUuid, String roleCode, String scopeKey, UUID sessionId,
            String turnKey, int round, UUID runId) {

        public Caller atRound(int next) {
            return new Caller(tenantId, contextId, userUuid, roleCode, scopeKey, sessionId, turnKey, next, runId);
        }
    }

    private final LlmPort llm;
    private final AiBudget budget;
    private final LlmCallRepository calls;
    private final Pricing pricing;
    private final Clock clock;
    private final JsonMapper json;

    public MeteredLlm(LlmPort llm, AiBudget budget, LlmCallRepository calls, Pricing pricing, Clock clock, JsonMapper json) {
        this.llm = llm;
        this.budget = budget;
        this.calls = calls;
        this.pricing = pricing;
        this.clock = clock;
        this.json = json;
    }

    public boolean available() {
        return llm.available();
    }

    public Reply ask(Caller caller, Task task, String system, String user, List<Tool> tools) {
        try {
            budget.check(caller);
        } catch (ReportException e) {
            record(caller, task, system, user, tools, Usage.NONE, 0, "REFUSED_QUOTA", e.code().getValue());
            throw e;
        }
        long started = System.nanoTime();
        List<Attempt> attempts = List.of();
        String status = "FAILED";
        String error = null;
        try {
            Reply reply = llm.ask(task, system, user, tools);
            attempts = reply.attempts();
            status = "OK";
            return reply;
        } catch (LlmException e) {
            attempts = e.attempts();
            error = e.getMessage();
            throw e;
        } catch (RuntimeException e) {
            error = e.getClass().getSimpleName();
            throw e;
        } finally {
            if (attempts.isEmpty()) {
                record(caller, task, system, user, tools, Usage.NONE, (System.nanoTime() - started) / 1_000_000, status, error);
            }
            for (Attempt attempt : attempts) {
                record(caller, task, system, user, tools, attempt.usage(), attempt.latencyMs(), attempt.error() == null ? "OK" : "FAILED",
                        attempt.error());
            }
        }
    }

    private void record(Caller caller, Task task, String system, String user, List<Tool> tools, Usage usage, long latencyMs, String status,
            String error) {
        try {
            calls.append(new Call(clock.instant(), caller.tenantId(), caller.contextId(), caller.userUuid(), caller.scopeKey(), task.name(),
                    caller.sessionId(), caller.turnKey(), caller.round(), caller.runId(), llm.model(task), usage.model(), usage.fallback(),
                    usage.inputTokens(), usage.outputTokens(), usage.cacheReadTokens(), usage.cacheWriteTokens(), pricing.microUsd(usage),
                    pricing.version(), latencyMs, status, error, system.length(), tools.isEmpty() ? 0 : json.writeValueAsString(tools).length(),
                    user.length()));
        } catch (RuntimeException e) {
            log.warn("usage row not written tenant={} task={} status={} cause={}", caller.tenantId(), task, status, e.getClass().getSimpleName());
        }
    }
}
