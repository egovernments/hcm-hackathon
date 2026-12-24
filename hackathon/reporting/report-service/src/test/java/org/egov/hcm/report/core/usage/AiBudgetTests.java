package org.egov.hcm.report.core.usage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.egov.hcm.report.core.config.Limits;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.egov.hcm.report.core.usage.MeteredLlm.Caller;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.store.ChatRepository;
import org.egov.hcm.report.store.LlmCallRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class AiBudgetTests {

    static final Instant NOW = Instant.parse("2030-03-10T18:00:00Z");

    final ConfigPort config = mock(ConfigPort.class);
    final LlmCallRepository calls = mock(LlmCallRepository.class);
    final ChatRepository chats = mock(ChatRepository.class);
    final AiBudget budget = new AiBudget(config, calls, chats, Clock.fixed(NOW, ZoneOffset.UTC));
    final UUID user = UUID.randomUUID();
    final UUID session = UUID.randomUUID();
    final Caller caller = new Caller("t1", "CTX_A", user, "ROLE_A", "t1|CTX_A|ROLE_A|BND_A", session, "msg-1", 0, null);

    void limits(Long daily, Integer turns, Double monthly) {
        when(config.limits()).thenReturn(new Limits(10L, null, 5, Duration.ofMinutes(15), 1, daily, turns, monthly));
    }

    void role(Long daily) {
        when(config.role("ROLE_A")).thenReturn(Optional.of(new RoleAccess("ROLE_A", "COUNTRY", List.of("*"), false, HistoryVisibility.OWN,
                List.of(), daily)));
    }

    static Map<String, String> refusal(Runnable check) {
        try {
            check.run();
        } catch (ReportException e) {
            assertThat(e.code()).isEqualTo(ErrorCode.AI_QUOTA_EXCEEDED);
            return e.params();
        }
        throw new AssertionError("no refusal");
    }

    @BeforeEach
    void defaults() {
        limits(1000L, 3, 2.0);
        role(null);
    }

    @Test
    void underEveryLimitTheCallGoesAhead() {
        when(chats.turns(session)).thenReturn(2L);
        when(calls.tokensSince(eq("t1"), eq(user), any())).thenReturn(999L);
        when(calls.costSince(eq("t1"), any())).thenReturn(1_999_999L);
        assertThatCode(() -> budget.check(caller)).doesNotThrowAnyException();
    }

    @Test
    void aFullSessionIsRefusedUntilANewOne() {
        when(chats.turns(session)).thenReturn(3L);
        assertThat(refusal(() -> budget.check(caller))).isEqualTo(Map.of("limit", "SESSION_TURNS"));
        assertThatCode(() -> budget.check(new Caller("t1", "CTX_A", user, "ROLE_A", "k", null, null, 0, UUID.randomUUID())))
                .doesNotThrowAnyException();
    }

    @Test
    void theDailyTokensComeFromTheRoleOrTheDefaultAndResetAtUtcMidnight() {
        when(calls.tokensSince("t1", user, Instant.parse("2030-03-10T00:00:00Z"))).thenReturn(1000L);
        assertThat(refusal(() -> budget.check(caller))).isEqualTo(Map.of("limit", "USER_DAILY_TOKENS", "retryAfterSeconds", "21600"));
        role(5000L);
        assertThatCode(() -> budget.check(caller)).doesNotThrowAnyException();
        assertThat(budget.today(caller).getDailyTokens()).isEqualTo(5000L);
        assertThat(budget.today(caller).getUsedTokensToday()).isEqualTo(1000L);
    }

    @Test
    void theTenantCapResetsOnTheFirstOfTheNextMonth() {
        when(calls.costSince("t1", Instant.parse("2030-03-01T00:00:00Z"))).thenReturn(2_000_000L);
        assertThat(refusal(() -> budget.check(caller)))
                .isEqualTo(Map.of("limit", "TENANT_MONTHLY_COST", "retryAfterSeconds", String.valueOf(Duration.between(NOW,
                        Instant.parse("2030-04-01T00:00:00Z")).toSeconds())));
    }

    @Test
    void zeroOrAbsentMeansNoLimit() {
        limits(0L, 0, 0.0);
        when(chats.turns(session)).thenReturn(10_000L);
        when(calls.tokensSince(any(), any(), any())).thenReturn(Long.MAX_VALUE);
        when(calls.costSince(any(), any())).thenReturn(Long.MAX_VALUE);
        assertThatCode(() -> budget.check(caller)).doesNotThrowAnyException();
        limits(null, null, null);
        assertThatCode(() -> budget.check(caller)).doesNotThrowAnyException();
        assertThat(budget.today(caller).getDailyTokens()).isZero();
    }

    @Test
    void aNegativeLimitIsAConfigurationProblem() {
        assertThat(new Limits(10L, null, 5, Duration.ofMinutes(15), 1, -1L, -1, -1.0).problems()).hasSize(3);
    }
}
