package org.egov.hcm.report.store;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.TestContainersConfig;
import org.egov.hcm.report.store.LlmCallRepository.Call;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;

@SpringBootTest
@Import(TestContainersConfig.class)
class LlmCallRepositoryTests {

    static final Instant T0 = Instant.parse("2030-03-10T12:00:00Z");

    @Autowired
    LlmCallRepository calls;

    @Autowired
    JdbcClient jdbc;

    final String tenant = "t" + UUID.randomUUID().toString().replace("-", "");
    final UUID user = UUID.randomUUID();

    Call call(UUID who, Instant at, long input, long output, long cost, String status) {
        return new Call(at, tenant, "CTX_A", who, tenant + "|CTX_A|ROLE_A|BND_DISTRICT_A1", "CHAT", UUID.randomUUID(), "msg-1", 0, null,
                "model-a", "model-a", false, input, output, 0, 0, cost, "test-prices-1", 5, status, null, 10, 20, 30);
    }

    @Test
    void aCallIsStoredWithItsSizesAndCannotBeChanged() {
        UUID id = calls.append(call(user, T0, 100, 10, 750, "OK"));
        Map<String, Object> row = jdbc.sql("SELECT * FROM llm_call WHERE id = :id").param("id", id).query().singleRow();
        assertThat(row).containsEntry("tenant_id", tenant).containsEntry("user_uuid", user).containsEntry("input_tokens", 100L)
                .containsEntry("cost_micro_usd", 750L).containsEntry("status", "OK").containsEntry("user_chars", 30);
        assertThatThrownBy(() -> jdbc.sql("UPDATE llm_call SET input_tokens = 0 WHERE id = :id").param("id", id).update())
                .isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> jdbc.sql("DELETE FROM llm_call WHERE id = :id").param("id", id).update())
                .isInstanceOf(DataAccessException.class);
    }

    @Test
    void sumsCountOnlyTheTenantTheUserAndTheTimeAsked() {
        UUID other = UUID.randomUUID();
        calls.append(call(user, T0, 100, 10, 750, "OK"));
        calls.append(call(user, T0.plusSeconds(60), 5, 5, 50, "FAILED"));
        calls.append(call(user, T0.minusSeconds(3600 * 24), 1000, 0, 9000, "OK"));
        calls.append(call(other, T0, 7, 0, 1, "OK"));
        assertThat(calls.tokensSince(tenant, user, T0)).isEqualTo(120);
        assertThat(calls.tokensSince(tenant, UUID.randomUUID(), T0)).isZero();
        assertThat(calls.costSince(tenant, T0)).isEqualTo(801);
        assertThat(calls.costSince("t-none", T0)).isZero();
    }
}
