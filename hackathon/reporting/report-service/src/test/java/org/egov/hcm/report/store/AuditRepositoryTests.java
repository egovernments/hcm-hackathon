package org.egov.hcm.report.store;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.egov.hcm.report.TestContainersConfig;
import org.egov.hcm.report.store.AuditRepository.Event;
import org.egov.hcm.report.store.AuditRepository.NewEvent;
import org.egov.hcm.report.store.AuditRepository.Query;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@Import(TestContainersConfig.class)
class AuditRepositoryTests {

    static final Instant T0 = Instant.parse("2030-01-01T00:00:00Z");

    @Autowired
    AuditRepository audit;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    JsonMapper json;

    final String tenant = "t" + UUID.randomUUID().toString().replace("-", "");
    final String context = "CTX_A";
    final UUID actor = UUID.randomUUID();
    final String scope = tenant + ":CTX_A:ROLE_A:BND_DISTRICT_A1";

    NewEvent event(String tenantId, String contextId, UUID who, String action, String objectId, Instant at) {
        return new NewEvent(at, tenantId, contextId, who, "ROLE_A", action, "REPORT_RUN", objectId,
                tenantId + ":CTX_A:ROLE_A:BND_DISTRICT_A1", "SUCCESS", null,
                List.of(UUID.randomUUID()), json.readTree("{\"rows\":10,\"format\":\"CSV\"}"), "corr-1");
    }

    Query query(UUID who, List<String> actions, String objectId, Instant from, Instant to, int limit, int offset) {
        return new Query(tenant, context, scope, who, actions, objectId, from, to, limit, offset);
    }

    @Test
    void appendedEventComesBackWithEveryField() {
        NewEvent n = event(tenant, context, actor, "REPORT_CREATED", "run-1", T0);
        UUID id = audit.append(n);
        Event e = audit.search(query(null, null, null, null, null, 10, 0)).items().getFirst();
        assertThat(e.id()).isEqualTo(id);
        assertThat(e.at()).isEqualTo(T0);
        assertThat(e.actor()).isEqualTo(actor);
        assertThat(e.action()).isEqualTo("REPORT_CREATED");
        assertThat(e.objectType()).isEqualTo("REPORT_RUN");
        assertThat(e.objectId()).isEqualTo("run-1");
        assertThat(e.scopeKey()).isEqualTo(n.scopeKey());
        assertThat(e.outcome()).isEqualTo("SUCCESS");
        assertThat(e.recipients()).isEqualTo(n.recipients());
        assertThat(e.detail()).isEqualTo(n.detail());
        assertThat(e.correlationId()).isEqualTo("corr-1");
    }

    @Test
    void searchFiltersPagingAndCount() {
        UUID other = UUID.randomUUID();
        for (int i = 0; i < 4; i++) {
            audit.append(event(tenant, context, actor, i % 2 == 0 ? "REPORT_CREATED" : "REPORT_DOWNLOADED", "run-" + i, T0.plus(i, ChronoUnit.HOURS)));
        }
        audit.append(event(tenant, context, other, "SCOPE_REFUSED", "run-9", T0.plus(9, ChronoUnit.HOURS)));

        Page<Event> all = audit.search(query(null, null, null, null, null, 10, 0));
        assertThat(all.totalCount()).isEqualTo(5);
        assertThat(all.items()).extracting(Event::objectId).containsExactly("run-9", "run-3", "run-2", "run-1", "run-0");

        Page<Event> page = audit.search(query(null, null, null, null, null, 2, 1));
        assertThat(page.totalCount()).isEqualTo(5);
        assertThat(page.items()).extracting(Event::objectId).containsExactly("run-3", "run-2");

        assertThat(audit.search(query(other, null, null, null, null, 10, 0)).totalCount()).isEqualTo(1);
        assertThat(audit.search(query(null, List.of("REPORT_DOWNLOADED", "SCOPE_REFUSED"), null, null, null, 10, 0)).totalCount()).isEqualTo(3);
        assertThat(audit.search(query(null, null, "run-2", null, null, 10, 0)).totalCount()).isEqualTo(1);
        Page<Event> dated = audit.search(query(null, null, null, T0.plus(1, ChronoUnit.HOURS), T0.plus(2, ChronoUnit.HOURS), 10, 0));
        assertThat(dated.items()).extracting(Event::objectId).containsExactly("run-2", "run-1");
    }

    @Test
    void otherTenantAndContextAreNeverReturned() {
        audit.append(event(tenant, context, actor, "REPORT_CREATED", "mine", T0));
        audit.append(event("z" + tenant, context, actor, "REPORT_CREATED", "other-tenant", T0));
        audit.append(event(tenant, "CTX_B", actor, "REPORT_CREATED", "other-context", T0));
        Page<Event> page = audit.search(query(null, null, null, null, null, 10, 0));
        assertThat(page.items()).extracting(Event::objectId).containsExactly("mine");
        assertThat(audit.search(query(null, null, "other-tenant", null, null, 10, 0)).totalCount()).isZero();
    }

    @Test
    void otherScopeKeyIsNeverReturnedNorCounted() {
        String otherScope = tenant + ":CTX_A:ROLE_A:BND_DISTRICT_B1";
        audit.append(event(tenant, context, actor, "REPORT_CREATED", "mine", T0));
        NewEvent refused = event(tenant, context, actor, "SCOPE_REFUSED", "refused", T0);
        audit.append(new NewEvent(refused.at(), tenant, context, actor, "ROLE_A", "SCOPE_REFUSED", "REPORT_RUN", "refused", otherScope,
                "REFUSED", "OUT_OF_SCOPE", List.of(), null, "corr-2"));
        audit.append(new NewEvent(T0, tenant, context, actor, "ROLE_A", "REPORT_CREATED", "REPORT_RUN", "other", otherScope,
                "SUCCESS", null, List.of(), null, "corr-3"));
        Page<Event> mine = audit.search(query(null, null, null, null, null, 10, 0));
        assertThat(mine.items()).extracting(Event::objectId).containsExactly("mine");
        assertThat(mine.totalCount()).isEqualTo(1);
        assertThat(audit.search(query(null, List.of("SCOPE_REFUSED"), null, null, null, 10, 0)).totalCount()).isZero();
        assertThat(audit.search(query(null, null, "refused", null, null, 10, 0)).totalCount()).isZero();
        Page<Event> other = audit.search(new Query(tenant, context, otherScope, null, null, null, null, null, 10, 0));
        assertThat(other.totalCount()).isEqualTo(2);
    }

    @Test
    void databaseRejectsUpdateDeleteAndTruncate() {
        UUID id = audit.append(event(tenant, context, actor, "REPORT_CREATED", "run-1", T0));
        assertThatThrownBy(() -> jdbc.sql("UPDATE audit_event SET action = 'REPORT_SHARED' WHERE id = :id").param("id", id).update())
                .isInstanceOf(DataAccessException.class).hasMessageContaining("append-only");
        assertThatThrownBy(() -> jdbc.sql("DELETE FROM audit_event WHERE id = :id").param("id", id).update())
                .isInstanceOf(DataAccessException.class).hasMessageContaining("append-only");
        assertThatThrownBy(() -> jdbc.sql("TRUNCATE audit_event").update())
                .isInstanceOf(DataAccessException.class).hasMessageContaining("append-only");
        assertThat(audit.search(query(null, null, null, null, null, 10, 0)).totalCount()).isEqualTo(1);
    }
}
