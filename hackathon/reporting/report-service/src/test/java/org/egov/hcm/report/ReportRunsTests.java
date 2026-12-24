package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.WorkflowPort.State;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.StoredFile;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;

class ReportRunsTests extends ReportFixture {

    static final String TENANT = "tenant.a";

    final String owner = UUID.randomUUID().toString();
    final String colleague = UUID.randomUUID().toString();

    @Autowired
    RunRepository runs;

    @Value("${report.internal.credential}")
    String credential;

    @BeforeEach
    void clean() {
        jdbc.sql("DELETE FROM report_share").update();
        jdbc.sql("DELETE FROM report_run").update();
    }

    String create(boolean isPrivate) throws Exception {
        return body(call("_create", owner, DISTRICT, Map.of("spec", spec(), "idempotencyKey", "key-" + UUID.randomUUID(),
                "private", isPrivate)).andExpect(status().isOk())).at("/run/id").asString();
    }

    ResultActions byId(String action, String user, String role, String id) throws Exception {
        return call(action, user, role, Map.of("tenantId", TENANT, "id", id));
    }

    ResultActions search(String user, String role, Map<String, Object> criteria) throws Exception {
        Map<String, Object> all = new HashMap<>(criteria);
        all.put("tenantId", TENANT);
        return call("_search", user, role, Map.of("criteria", all)).andExpect(status().isOk());
    }

    void age(String id) {
        jdbc.sql("UPDATE report_run SET updated_at = now() - interval '1 hour' WHERE id = :id").param("id", UUID.fromString(id)).update();
    }

    void claim(String id) {
        assertThat(runs.claim(UUID.fromString(id), TENANT, null, Instant.now(), 60)).isPresent();
    }

    @Test
    void historyIsSharedInsideTheScopeKeyOnly() throws Exception {
        String shared = create(false);
        String hidden = create(true);
        Map<String, Object> campaign = Map.of("contextId", "CTX-A");
        search(owner, DISTRICT, campaign).andExpect(jsonPath("$.runs[*].id", contains(hidden, shared)));
        search(colleague, DISTRICT, campaign).andExpect(jsonPath("$.runs[*].id", contains(shared)));
        search(colleague, NATIONAL, campaign).andExpect(jsonPath("$.totalCount").value(0));
        search(owner, DISTRICT, Map.of()).andExpect(jsonPath("$.totalCount").value(2));
        search(colleague, DISTRICT, Map.of()).andExpect(jsonPath("$.totalCount").value(0));
        search(owner, DISTRICT, Map.of("contextId", "CTX-A", "status", List.of("COMPLETED"))).andExpect(jsonPath("$.totalCount").value(0));
        byId("_get", colleague, DISTRICT, shared).andExpect(status().isOk());
        for (ResultActions refused : List.of(byId("_get", colleague, DISTRICT, hidden), byId("_get", colleague, NATIONAL, shared),
                byId("_get", owner, "NO_ROLE", shared), byId("_get", owner, DISTRICT, UUID.randomUUID().toString()))) {
            refused.andExpect(status().isNotFound()).andExpect(jsonPath("$.Errors[0].code").value("NOT_FOUND"));
        }
    }

    @Test
    void aStoredFileReferenceIsNeverReturned() throws Exception {
        String id = create(false);
        claim(id);
        runs.complete(UUID.fromString(id), TENANT, runs.findForExecution(UUID.fromString(id), TENANT).orElseThrow().attempt(),
                List.of(new StoredFile(1, "a.csv", "text/csv", 3L, 1, 0.01, "secret-reference")),
                3, null, Instant.now());
        String text = byId("_get", owner, DISTRICT, id).andExpect(jsonPath("$.run.status").value("COMPLETED"))
                .andExpect(jsonPath("$.run.files[0].fileName").value("a.csv"))
                .andExpect(jsonPath("$.run.rowCounts.written").value(3))
                .andReturn().getResponse().getContentAsString();
        assertThat(text).doesNotContain("secret-reference");
        byId("_cancel", owner, DISTRICT, id).andExpect(status().isConflict())
                .andExpect(jsonPath("$.Errors[0].code").value("RUN_NOT_CANCELLABLE"));
    }

    @Test
    void aSummaryIsReturnedOnlyInTheScopeItWasMadeIn() throws Exception {
        String id = create(false);
        claim(id);
        runs.complete(UUID.fromString(id), TENANT, runs.findForExecution(UUID.fromString(id), TENANT).orElseThrow().attempt(),
                List.of(), 3, json.readTree("{\"text\":\"Rows in the report: 3.\",\"source\":\"TEMPLATE\"}"), Instant.now());
        Map<String, Object> campaign = Map.of("contextId", "CTX-A");
        for (String user : List.of(owner, colleague)) {
            byId("_get", user, DISTRICT, id).andExpect(jsonPath("$.run.summary.text").value("Rows in the report: 3."));
            search(user, DISTRICT, campaign).andExpect(jsonPath("$.runs[0].summary.text").value("Rows in the report: 3."));
        }
        byId("_get", owner, NATIONAL, id).andExpect(status().isOk()).andExpect(jsonPath("$.run.id").value(id))
                .andExpect(jsonPath("$.run.summary").doesNotExist());
        search(owner, NATIONAL, campaign).andExpect(jsonPath("$.runs[*].id", contains(id)))
                .andExpect(jsonPath("$.runs[0].summary").doesNotExist());
        search(owner, DISTRICT, Map.of()).andExpect(jsonPath("$.runs[*].id", contains(id)))
                .andExpect(jsonPath("$.runs[0].summary").doesNotExist());
    }

    @Test
    void onlyTheOwnerCancelsAndTheFirstCancelIsAudited() throws Exception {
        String queued = create(false);
        byId("_cancel", colleague, DISTRICT, queued).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.Errors[0].code").value("FEATURE_NOT_ALLOWED"));
        for (int i = 0; i < 2; i++) {
            byId("_cancel", owner, DISTRICT, queued).andExpect(status().isOk()).andExpect(jsonPath("$.run.status").value("CANCELLED"));
        }
        String running = create(false);
        claim(running);
        for (int i = 0; i < 2; i++) {
            byId("_cancel", owner, DISTRICT, running).andExpect(status().isOk())
                    .andExpect(jsonPath("$.run.status").value("RUNNING")).andExpect(jsonPath("$.run.cancelRequested").value(true));
        }
        for (String id : List.of(queued, running)) {
            assertThat(jdbc.sql("SELECT count(*) FROM audit_event WHERE action = 'REPORT_CANCELLED' AND object_id = :id")
                    .param("id", id).query(Long.class).single()).isEqualTo(1);
        }
        age(running);
        byId("_get", owner, DISTRICT, running).andExpect(jsonPath("$.run.status").value("CANCELLED"));
    }

    @Test
    void aQueuedRunTheWorkflowDoesNotKnowIsTriggeredAgain() throws Exception {
        String id = create(false);
        byId("_get", owner, DISTRICT, id).andExpect(jsonPath("$.run.status").value("QUEUED"));
        verify(workflow, never()).state(any(), any());
        age(id);
        doReturn(State.UNKNOWN).when(workflow).state("report-generate", "report__" + id);
        byId("_get", owner, DISTRICT, id).andExpect(jsonPath("$.run.status").value("QUEUED"));
        byId("_get", owner, DISTRICT, id).andExpect(status().isOk());
        verify(workflow, times(1)).state(any(), any());
        verify(workflow, times(2)).trigger(any(), any(), any());
    }

    void dispatch(int limit) throws Exception {
        mvc.perform(post("/report-service-internal/v1/internal/schedules/_dispatch").header("Authorization", "Bearer " + credential)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("RequestInfo", Map.of("apiId", "test-dag"),
                        "dueBefore", "2020-01-01T00:00:00Z", "limit", limit)))).andExpect(status().isOk());
    }

    String waiting() throws Exception {
        String id = create(false);
        age(id);
        return id;
    }

    String storedStatus(String id) {
        return runs.findForExecution(UUID.fromString(id), TENANT).orElseThrow().status();
    }

    @Test
    void dispatchHandsOverOnlyRunsThatHaveWaited() throws Exception {
        String fresh = create(false);
        String cancelled = waiting();
        byId("_cancel", owner, DISTRICT, cancelled).andExpect(status().isOk());
        age(cancelled);
        String started = create(false);
        claim(started);
        age(started);
        String waiting = waiting();
        clearInvocations(workflow);
        doReturn(State.UNKNOWN).when(workflow).state(any(), any());

        dispatch(100);
        verify(workflow, timeout(5000)).trigger("report-generate", "report__" + waiting, Map.of("runId", waiting, "tenantId", TENANT));
        dispatch(100);
        verify(workflow, after(500).times(1)).trigger(any(), any(), any());
        verify(workflow, times(1)).state(any(), any());
        assertThat(List.of(storedStatus(fresh), storedStatus(cancelled), storedStatus(started), storedStatus(waiting)))
                .containsExactly("QUEUED", "CANCELLED", "RUNNING", "QUEUED");
    }

    @Test
    void aWaitingRunWhoseWorkflowFailedEndsAsFailedAndOneInProgressIsLeftAlone() throws Exception {
        String failed = waiting();
        String inProgress = waiting();
        clearInvocations(workflow);
        doReturn(State.FAILED).when(workflow).state("report-generate", "report__" + failed);
        doReturn(State.QUEUED).when(workflow).state("report-generate", "report__" + inProgress);

        dispatch(100);
        verify(workflow, timeout(5000)).state("report-generate", "report__" + inProgress);
        verify(workflow, after(500).never()).trigger(any(), any(), any());
        assertThat(storedStatus(failed)).isEqualTo("FAILED");
        assertThat(storedStatus(inProgress)).isEqualTo("QUEUED");
    }

    @Test
    void handingOverKeepsToTheLimitTakesTurnsAndStopsWhileTheEngineIsDown() throws Exception {
        String first = waiting();
        String second = waiting();
        jdbc.sql("UPDATE report_run SET updated_at = now() - interval '2 hours' WHERE id = :id").param("id", UUID.fromString(first)).update();
        clearInvocations(workflow);
        doReturn(State.QUEUED).when(workflow).state(any(), any());
        dispatch(1);
        verify(workflow, timeout(5000)).state("report-generate", "report__" + first);
        verify(workflow, after(500).never()).state("report-generate", "report__" + second);
        dispatch(1);
        verify(workflow, timeout(5000)).state("report-generate", "report__" + second);

        age(first);
        age(second);
        clearInvocations(workflow);
        doThrow(new ReportException(ErrorCode.WORKFLOW_UNAVAILABLE, "Down", "Test", Map.of())).when(workflow).state(any(), any());
        dispatch(100);
        verify(workflow, timeout(5000)).state(any(), any());
        verify(workflow, after(500).times(1)).state(any(), any());
        assertThat(List.of(storedStatus(first), storedStatus(second))).containsOnly("QUEUED");
    }

    @Test
    void aStuckRunWhoseWorkflowEndedFailsAsRetryable() throws Exception {
        doReturn(State.FAILED).when(workflow).state(any(), any());
        String queued = create(false);
        age(queued);
        byId("_get", owner, DISTRICT, queued).andExpect(jsonPath("$.run.status").value("FAILED"))
                .andExpect(jsonPath("$.run.failureCode").value("WORKFLOW_UNAVAILABLE")).andExpect(jsonPath("$.run.retryable").value(true));
        String running = create(false);
        claim(running);
        byId("_get", owner, DISTRICT, running).andExpect(jsonPath("$.run.status").value("RUNNING"));
        age(running);
        doThrow(new ReportException(ErrorCode.WORKFLOW_UNAVAILABLE, "Down", "Test", Map.of())).when(workflow).state(any(), any());
        byId("_get", owner, DISTRICT, running).andExpect(jsonPath("$.run.status").value("RUNNING"));
        doReturn(State.FAILED).when(workflow).state(any(), any());
        byId("_get", owner, DISTRICT, running).andExpect(jsonPath("$.run.failureCode").value("EXPORT_FAILED"));
    }
}
