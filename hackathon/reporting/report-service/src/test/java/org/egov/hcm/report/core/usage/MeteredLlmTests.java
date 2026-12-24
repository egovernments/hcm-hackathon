package org.egov.hcm.report.core.usage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.core.usage.MeteredLlm.Caller;
import org.egov.hcm.report.core.usage.Pricing.Price;
import org.egov.hcm.report.core.usage.Pricing.Settings;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.LlmPort;
import org.egov.hcm.report.port.LlmPort.Attempt;
import org.egov.hcm.report.port.LlmPort.LlmException;
import org.egov.hcm.report.port.LlmPort.Reply;
import org.egov.hcm.report.port.LlmPort.Task;
import org.egov.hcm.report.port.LlmPort.Usage;
import org.egov.hcm.report.store.LlmCallRepository;
import org.egov.hcm.report.store.LlmCallRepository.Call;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataAccessResourceFailureException;
import tools.jackson.databind.json.JsonMapper;

class MeteredLlmTests {

    final LlmPort llm = mock(LlmPort.class);
    final AiBudget budget = mock(AiBudget.class);
    final LlmCallRepository calls = mock(LlmCallRepository.class);
    final MeteredLlm metered = new MeteredLlm(llm, budget, calls, new Pricing(new Settings("test-prices-1", Map.of())),
            Clock.fixed(Instant.parse("2030-03-10T12:00:00Z"), ZoneOffset.UTC), JsonMapper.shared());
    final Caller caller = new Caller("t1", "CTX_A", UUID.randomUUID(), "ROLE_A", "t1|CTX_A|ROLE_A|BND_A", UUID.randomUUID(), "msg-1", 0, null);

    @Test
    void aFailedUsageWriteKeepsTheAnswerAndTheOriginalError() {
        doThrow(new DataAccessResourceFailureException("down")).when(calls).append(any());
        Reply reply = new Reply(null, null, "text", "model-a", 1, 1);
        when(llm.ask(any(), any(), any(), any())).thenReturn(reply);
        assertThat(metered.ask(caller, Task.CHAT, "s", "u", List.of())).isSameAs(reply);

        when(llm.ask(any(), any(), any(), any())).thenThrow(new LlmException("HTTP_529"));
        assertThatThrownBy(() -> metered.ask(caller, Task.CHAT, "s", "u", List.of())).isInstanceOf(LlmException.class).hasMessage("HTTP_529");

        doThrow(new ReportException(ErrorCode.AI_QUOTA_EXCEEDED, "m", "d", Map.of("limit", "SESSION_TURNS"))).when(budget).check(any());
        assertThatThrownBy(() -> metered.ask(caller, Task.CHAT, "s", "u", List.of())).isInstanceOfSatisfying(ReportException.class,
                e -> assertThat(e.code()).isEqualTo(ErrorCode.AI_QUOTA_EXCEEDED));
    }

    @Test
    void eachAttemptIsOneRowPricedAtItsOwnModel() {
        MeteredLlm priced = new MeteredLlm(llm, budget, calls, new Pricing(new Settings("test-prices-1",
                Map.of("model-a", new Price(10, 0, 0, 0), "model-b", new Price(1, 0, 0, 0)))),
                Clock.fixed(Instant.parse("2030-03-10T12:00:00Z"), ZoneOffset.UTC), JsonMapper.shared());
        when(llm.ask(any(), any(), any(), any())).thenReturn(new Reply(null, null, "text", List.of(
                new Attempt(new Usage("model-a", 100, 0, 0, 0, false), "STOPPED_refusal", 5),
                new Attempt(new Usage("model-b", 100, 0, 0, 0, true), null, 7))));
        priced.ask(caller, Task.CHAT, "s", "u", List.of());
        ArgumentCaptor<Call> rows = ArgumentCaptor.forClass(Call.class);
        verify(calls, times(2)).append(rows.capture());
        assertThat(rows.getAllValues()).extracting(Call::modelUsed, Call::costMicroUsd, Call::status, Call::errorCode, Call::fallback, Call::latencyMs)
                .containsExactly(tuple("model-a", 1000L, "FAILED", "STOPPED_refusal", false, 5L), tuple("model-b", 100L, "OK", null, true, 7L));
    }
}
