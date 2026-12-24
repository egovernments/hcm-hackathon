package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.Run;
import tools.jackson.databind.JsonNode;

@TestPropertySource(properties = {"report.run.heartbeat=PT0.1S", "report.export.temp-dir=target/export-share-tests"})
class ReportShareTests extends ReportFixture {

    @Value("${report.internal.credential}")
    String credential;

    @Autowired
    RunRepository runs;

    final String national = UUID.randomUUID().toString();
    final String district = UUID.randomUUID().toString();
    final String stranger = UUID.randomUUID().toString();

    @BeforeEach
    void roles() {
        doReturn(List.of()).when(directory).roles(any(), any());
        doReturn(List.of(DISTRICT)).when(directory).roles(any(), eq(OWNER));
        doReturn(List.of(NATIONAL)).when(directory).roles(any(), eq(national));
        doReturn(List.of(DISTRICT)).when(directory).roles(any(), eq(district));
    }

    Run run(String id) {
        return runs.findForExecution(UUID.fromString(id), "tenant.a").orElseThrow();
    }

    void internal(String path, Map<String, Object> body) throws Exception {
        mvc.perform(post("/report-service-internal/v1/internal/" + path).header("Authorization", "Bearer " + credential)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body))).andExpect(status().isOk());
    }

    Run execute(String id) throws Exception {
        internal("runs/_execute", Map.of("RequestInfo", Map.of("apiId", "test-dag"), "tenantId", "tenant.a", "runId", id,
                "workflowRunId", "report__" + id));
        long end = System.nanoTime() + Duration.ofSeconds(30).toNanos();
        while (List.of("QUEUED", "RUNNING").contains(run(id).status()) && System.nanoTime() < end) {
            Thread.sleep(50);
        }
        return run(id);
    }

    String create(String user, String role, Map<String, Object> spec) throws Exception {
        return body(call("_create", user, role, Map.of("spec", spec, "idempotencyKey", "key-" + UUID.randomUUID(),
                "acknowledgeLarge", true)).andExpect(status().isOk())).at("/run/id").asString();
    }

    String completed(String user, String role, Map<String, Object> spec) throws Exception {
        String id = create(user, role, spec);
        assertThat(execute(id).status()).isEqualTo("COMPLETED");
        return id;
    }

    static Map<String, Object> withoutNames() {
        return spec("sheets", List.of(Map.of("key", "data", "columns", List.of("boundary", "cycle"))));
    }

    JsonNode share(String user, String role, String id, List<String> to, int expected) throws Exception {
        return body(call("_share", user, role, Map.of("tenantId", "tenant.a", "id", id, "recipients", to,
                "channels", List.of("IN_APP", "EMAIL"))).andExpect(status().is(expected)));
    }

    List<String> events(String recipient, String object) throws Exception {
        for (int i = 0; i < 100 && count(recipient, object) == 0; i++) {
            Thread.sleep(20);
        }
        return jdbc.sql("SELECT event_type FROM notification WHERE recipient_uuid = :r AND object_id = :o ORDER BY created_at")
                .param("r", UUID.fromString(recipient)).param("o", UUID.fromString(object)).query(String.class).list();
    }

    long count(String recipient, String object) {
        return jdbc.sql("SELECT count(*) FROM notification WHERE recipient_uuid = :r AND object_id = :o")
                .param("r", UUID.fromString(recipient)).param("o", UUID.fromString(object)).query(Long.class).single();
    }

    @Test
    void aRecipientWhoseScopeCoversTheRunCanOpenAndDownloadIt() throws Exception {
        String id = completed(OWNER, DISTRICT, withoutNames());
        Map<String, Object> open = Map.of("tenantId", "tenant.a", "id", id);
        call("_get", national, NATIONAL, open).andExpect(status().isNotFound());

        JsonNode sent = share(OWNER, DISTRICT, id, List.of(national), 200).at("/share/recipients/0");
        assertThat(sent.get("status").asString()).isEqualTo("SENT");
        assertThat(sent.at("/channels/0/status").asString()).isEqualTo("SENT");
        assertThat(sent.at("/channels/0").has("failureCode")).isFalse();
        assertThat(sent.at("/channels/1/status").asString()).isEqualTo("FAILED");
        assertThat(sent.at("/channels/1/failureCode").asString()).isEqualTo("NOTIFICATION_FAILED");
        assertThat(events(national, id)).containsExactly("REPORT_SHARED");

        call("_get", national, NATIONAL, open).andExpect(status().isOk());
        String path = body(call("_download", national, NATIONAL, open).andExpect(status().isOk())).at("/files/0/downloadPath").asString();
        assertThat(path).isNotBlank();
        call("_get", stranger, NATIONAL, open).andExpect(status().isNotFound());
        assertThat(jdbc.sql("SELECT count(*) FROM audit_event WHERE object_id = :id AND action = 'REPORT_SHARED'")
                .param("id", id).query(Long.class).single()).isEqualTo(1);
    }

    @Test
    void aRecipientOutsideTheScopeAndAnUnknownOneLookTheSameAndGetNothing() throws Exception {
        String id = completed(national, NATIONAL, withoutNames());
        JsonNode recipients = share(national, NATIONAL, id, List.of(district, stranger), 200).at("/share/recipients");
        for (int i = 0; i < 2; i++) {
            assertThat(recipients.get(i).get("status").asString()).isEqualTo("FAILED");
            assertThat(recipients.get(i).get("failureCode").asString()).isEqualTo("NOTIFICATION_FAILED");
            assertThat(recipients.get(i).has("channels")).isFalse();
        }
        assertThat(count(district, id)).isZero();
        call("_get", district, DISTRICT, Map.of("tenantId", "tenant.a", "id", id)).andExpect(status().isNotFound());
    }

    @Test
    void personalDataIsNotSharedWithARoleThatMayNotSeeIt() throws Exception {
        assertThat(config.role(DISTRICT).orElseThrow().personalData()).isTrue();
        assertThat(config.role(NATIONAL).orElseThrow().personalData()).isFalse();
        String id = completed(OWNER, DISTRICT, spec());
        assertThat(share(OWNER, DISTRICT, id, List.of(national), 200).at("/share/recipients/0/status").asString()).isEqualTo("FAILED");
    }

    List<String> listed(String user, String role, boolean includeShared, String... ids) throws Exception {
        Map<String, Object> criteria = Map.of("tenantId", "tenant.a", "contextId", "CTX-A", "mine", true,
                "includeShared", includeShared, "ids", List.of(ids));
        JsonNode runs = body(call("_search", user, role, Map.of("criteria", criteria)).andExpect(status().isOk())).get("runs");
        return runs.valueStream().map(run -> run.get("id").asString()).toList();
    }

    @Test
    void myReportsListIncludesRunsSharedWithMeThatMyScopeCovers() throws Exception {
        String toNational = completed(OWNER, DISTRICT, withoutNames());
        String unshared = completed(OWNER, DISTRICT, withoutNames());
        String own = completed(national, NATIONAL, withoutNames());
        share(OWNER, DISTRICT, toNational, List.of(national), 200);
        jdbc.sql("INSERT INTO report_share (id, tenant_id, run_id, recipient_uuid, shared_by, created_at) VALUES (:id, 'tenant.a', :run, :to, :by, now())")
                .param("id", UUID.randomUUID()).param("run", UUID.fromString(own)).param("to", UUID.fromString(district))
                .param("by", UUID.fromString(national)).update();

        assertThat(listed(national, NATIONAL, true, toNational, unshared, own)).containsExactlyInAnyOrder(toNational, own);
        assertThat(listed(national, NATIONAL, false, toNational, unshared, own)).containsExactly(own);
        assertThat(listed(district, DISTRICT, true, toNational, unshared, own)).isEmpty();
        call("_get", district, DISTRICT, Map.of("tenantId", "tenant.a", "id", own)).andExpect(status().isNotFound());
    }

    @Test
    void anUnfinishedRunCannotBeShared() throws Exception {
        String id = create(OWNER, DISTRICT, withoutNames());
        assertThat(share(OWNER, DISTRICT, id, List.of(national), 409).at("/Errors/0/code").asString()).isEqualTo("RUN_NOT_READY");
    }

    @Test
    void theOwnerIsToldOnceWhenTheReportIsReady() throws Exception {
        String id = completed(OWNER, DISTRICT, withoutNames());
        assertThat(events(OWNER, id)).containsExactly("REPORT_READY");
        execute(id);
        assertThat(count(OWNER, id)).isEqualTo(1);
    }

    @Test
    void theOwnerIsToldWhenTheReportFails() throws Exception {
        String id = create(OWNER, DISTRICT, withoutNames());
        doReturn(List.of()).when(directory).roles(any(), eq(OWNER));
        assertThat(execute(id).status()).isEqualTo("FAILED");
        assertThat(events(OWNER, id)).containsExactly("REPORT_FAILED");
    }

    @Test
    void everyRunOfAScheduleReachesTheRecipientsItCovers() throws Exception {
        String id = null;
        UUID schedule = UUID.randomUUID();
        for (int day = 1; day <= 2; day++) {
            id = create(OWNER, DISTRICT, withoutNames());
            if (day == 1) {
                jdbc.sql("""
                        INSERT INTO report_schedule (id, tenant_id, context_id, owner_uuid, role_code, scope_key, template_code, spec, type,
                            parameters, timezone, recipients, channels, status, next_run_at, idempotency_key, request_hash, created_at)
                        SELECT :schedule, tenant_id, context_id, owner_uuid, role_code, scope_key, template_code, spec, 'DAILY', '{}'::jsonb,
                            'UTC', CAST(:recipients AS jsonb), '["IN_APP", "SMS"]'::jsonb, 'ACTIVE', now() + interval '1 day', :key, 'h', now()
                        FROM report_run WHERE id = :run
                        """).param("schedule", schedule).param("recipients", json.writeValueAsString(List.of(national, stranger)))
                        .param("key", "key-" + schedule).param("run", UUID.fromString(id)).update();
            }
            jdbc.sql("UPDATE report_run SET schedule_id = :s WHERE id = :id").param("s", schedule).param("id", UUID.fromString(id)).update();
            assertThat(execute(id).status()).isEqualTo("COMPLETED");
            assertThat(events(OWNER, id)).containsExactly("REPORT_READY");
            assertThat(events(national, id)).containsExactly("REPORT_READY");
            assertThat(count(stranger, id)).isZero();
            call("_get", national, NATIONAL, Map.of("tenantId", "tenant.a", "id", id)).andExpect(status().isOk());
        }
    }

    @Test
    void onlyTheOwnerCanShareAPrivateReport() throws Exception {
        String id = body(call("_create", OWNER, DISTRICT, Map.of("spec", withoutNames(), "idempotencyKey", "key-" + UUID.randomUUID(),
                "acknowledgeLarge", true, "private", true)).andExpect(status().isOk())).at("/run/id").asString();
        execute(id);
        assertThat(share(OWNER, DISTRICT, id, List.of(national), 200).at("/share/recipients/0/status").asString()).isEqualTo("SENT");
        assertThat(share(national, NATIONAL, id, List.of(OWNER), 403).at("/Errors/0/code").asString()).isEqualTo("FEATURE_NOT_ALLOWED");
    }
}
