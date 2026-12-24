package org.egov.hcm.report.core.usage;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Objects;
import org.egov.hcm.report.core.config.Limits;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.core.usage.MeteredLlm.Caller;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.store.ChatRepository;
import org.egov.hcm.report.store.LlmCallRepository;
import org.springframework.stereotype.Component;

@Component
public class AiBudget {

    private final ConfigPort config;
    private final LlmCallRepository calls;
    private final ChatRepository chats;
    private final Clock clock;

    public AiBudget(ConfigPort config, LlmCallRepository calls, ChatRepository chats, Clock clock) {
        this.config = config;
        this.calls = calls;
        this.chats = chats;
        this.clock = clock;
    }

    public void check(Caller caller) {
        Limits limits = config.limits();
        Instant now = clock.instant();
        int turns = Objects.requireNonNullElse(limits.aiSessionTurns(), 0);
        if (caller.sessionId() != null && turns > 0 && chats.turns(caller.sessionId()) >= turns) {
            throw refused("SESSION_TURNS", null, "This chat is too long.", "Start a new chat to continue.");
        }
        LocalDate today = LocalDate.ofInstant(now, ZoneOffset.UTC);
        long daily = dailyTokens(caller.roleCode());
        if (caller.userUuid() != null && daily > 0 && calls.tokensSince(caller.tenantId(), caller.userUuid(), start(today)) >= daily) {
            throw refused("USER_DAILY_TOKENS", Duration.between(now, start(today.plusDays(1))), "You have used today's assistant limit.",
                    "You can still use the report catalogue. The limit resets tomorrow.");
        }
        double monthly = Objects.requireNonNullElse(limits.aiTenantMonthlyCostUsd(), 0d);
        LocalDate month = today.withDayOfMonth(1);
        if (monthly > 0 && calls.costSince(caller.tenantId(), start(month)) >= Math.round(monthly * 1_000_000)) {
            throw refused("TENANT_MONTHLY_COST", Duration.between(now, start(month.plusMonths(1))),
                    "The assistant limit of your organisation is used up for this month.",
                    "You can still use the report catalogue. The limit resets next month.");
        }
    }

    public org.egov.hcm.report.model.AiBudget today(Caller caller) {
        Instant from = start(LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC));
        return new org.egov.hcm.report.model.AiBudget(calls.tokensSince(caller.tenantId(), caller.userUuid(), from),
                dailyTokens(caller.roleCode()));
    }

    private long dailyTokens(String roleCode) {
        Long role = roleCode == null ? null : config.role(roleCode).map(RoleAccess::aiDailyTokens).orElse(null);
        return role != null ? role : Objects.requireNonNullElse(config.limits().aiDailyTokens(), 0L);
    }

    private static Instant start(LocalDate day) {
        return day.atStartOfDay(ZoneOffset.UTC).toInstant();
    }

    private static ReportException refused(String limit, Duration retryAfter, String message, String description) {
        Map<String, String> params = retryAfter == null ? Map.of("limit", limit)
                : Map.of("limit", limit, "retryAfterSeconds", String.valueOf(retryAfter.toSeconds()));
        return new ReportException(ErrorCode.AI_QUOTA_EXCEEDED, message, description, params);
    }
}
