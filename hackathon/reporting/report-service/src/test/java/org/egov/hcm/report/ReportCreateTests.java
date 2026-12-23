package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.ResultActions;

class ReportCreateTests extends ReportFixture {

    @MockitoSpyBean
    AnalyticsStorePort store;

    ResultActions create(String role, String key, Map<String, Object> spec, Object... more) throws Exception {
        Map<String, Object> body = new HashMap<>(Map.of("spec", spec, "idempotencyKey", key));
        for (int i = 0; i < more.length; i += 2) {
            body.put((String) more[i], more[i + 1]);
        }
        return call("_create", OWNER, role, body);
    }

    static String key() {
        return "key-" + UUID.randomUUID();
    }

    List<String> audited(String id) {
        return jdbc.sql("SELECT action FROM audit_event WHERE object_id = :id ORDER BY action").param("id", id)
                .query(String.class).list();
    }

    @Test
    void aRunIsQueuedAuditedAndTriggeredWithIdsOnly() throws Exception {
        ResultActions result = create(DISTRICT, key(), spec("timezone", "UTC")).andExpect(status().isOk())
                .andExpect(jsonPath("$.run.status").value("QUEUED"))
                .andExpect(jsonPath("$.run.owner").value(OWNER))
                .andExpect(jsonPath("$.run.scopeKey").value("tenant.a|CTX-A|DISTRICT_SUPERVISOR|BND_DISTRICT_A1"))
                .andExpect(jsonPath("$.run.rowCounts.estimated").value(3))
                .andExpect(jsonPath("$.run.acknowledgedLarge").value(false));
        String id = body(result).at("/run/id").asString();
        assertThat(audited(id)).containsExactly("REPORT_CREATED");
        verify(workflow).trigger("report-generate", "report__" + id, Map.of("runId", id, "tenantId", "tenant.a"));
    }

    @Test
    void theSameKeyAndBodyGivesOneRunAndAnotherBodyAConflict() throws Exception {
        String key = key();
        Map<String, Object> filters = new LinkedHashMap<>();
        filters.put("cycle", Map.of("values", List.of(1)));
        filters.put("date_range", Map.of("from", "2026-03-01"));
        Map<String, Object> reordered = new LinkedHashMap<>();
        reordered.put("date_range", filters.get("date_range"));
        reordered.put("cycle", filters.get("cycle"));
        String first = body(create(DISTRICT, key, spec("filters", filters))).at("/run/id").asString();
        assertThat(body(create(DISTRICT, key, spec("filters", reordered))).at("/run/id").asString()).isEqualTo(first);
        create(DISTRICT, key, spec("format", "XLSX")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.Errors[0].code").value("IDEMPOTENCY_KEY_CONFLICT"));
        verify(workflow, times(2)).trigger("report-generate", "report__" + first, Map.of("runId", first, "tenantId", "tenant.a"));
        jdbc.sql("UPDATE report_run SET status = 'RUNNING' WHERE id = :id").param("id", UUID.fromString(first)).update();
        create(DISTRICT, key, spec("filters", filters)).andExpect(jsonPath("$.run.status").value("RUNNING"));
        verify(workflow, times(2)).trigger(any(), any(), any());
    }

    @Test
    void theStoredHashOfARequestStaysTheSameAcrossReleases() throws Exception {
        Map<String, Object> spec = spec("filters", Map.of("date_range", Map.of("from", "2026-03-01"), "cycle", Map.of("values", List.of(1))));
        String id = body(create(DISTRICT, key(), spec).andExpect(status().isOk())).at("/run/id").asString();
        assertThat(jdbc.sql("SELECT request_hash FROM report_run WHERE id = :id").param("id", UUID.fromString(id))
                .query(String.class).single()).isEqualTo("a0a2303f8694967d5921ed9d103895c8d763d0b4dd849631b14f2d3f08eee17e");
    }

    @Test
    void aLargeReportNeedsAnAcknowledgementWhichIsAudited() throws Exception {
        create(NATIONAL, key(), spec()).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("LARGE_REPORT_NOT_ACKNOWLEDGED"))
                .andExpect(jsonPath("$.Errors[0].params.estimatedRows").value("5"));
        verify(workflow, never()).trigger(any(), any(), any());
        ResultActions accepted = create(NATIONAL, key(), spec(), "acknowledgeLarge", true).andExpect(status().isOk())
                .andExpect(jsonPath("$.run.acknowledgedLarge").value(true));
        assertThat(audited(body(accepted).at("/run/id").asString())).containsExactly("LARGE_REPORT_ACKNOWLEDGED", "REPORT_CREATED");
    }

    @Test
    void withTheWorkflowEngineDownTheRunStaysQueuedAndAReplayStartsIt() throws Exception {
        doThrow(new ReportException(ErrorCode.WORKFLOW_UNAVAILABLE, "Down", "Test", Map.of())).when(workflow).trigger(any(), any(), any());
        String key = key();
        String id = body(create(DISTRICT, key, spec()).andExpect(status().isOk()).andExpect(jsonPath("$.run.status").value("QUEUED")))
                .at("/run/id").asString();
        doReturn("started").when(workflow).trigger(any(), any(), any());
        create(DISTRICT, key, spec()).andExpect(jsonPath("$.run.id").value(id));
        verify(workflow, times(2)).trigger("report-generate", "report__" + id, Map.of("runId", id, "tenantId", "tenant.a"));
    }

    static Map<String, Object> pdf() {
        Map<String, Object> pdf = spec("templateCode", "STOCK_RECONCILIATION", "format", "PDF");
        pdf.remove("sheets");
        return pdf;
    }

    @Test
    void aPdfWithinItsLimitIsPreviewedAndCreated() throws Exception {
        call("_preview", OWNER, DISTRICT, Map.of("spec", pdf())).andExpect(status().isOk())
                .andExpect(jsonPath("$.preview.filePlan.format").value("PDF"))
                .andExpect(jsonPath("$.preview.filePlan.parts").value(1))
                .andExpect(jsonPath("$.preview.filePlan.sheets").value(0))
                .andExpect(jsonPath("$.preview.advisory").doesNotExist());
        create(DISTRICT, key(), pdf()).andExpect(status().isOk())
                .andExpect(jsonPath("$.run.status").value("QUEUED"))
                .andExpect(jsonPath("$.run.format").value("PDF"));
    }

    @Test
    void aPdfAboveItsLimitIsRefusedAlsoWhenAcknowledged() throws Exception {
        doReturn(List.of(Map.of("n", 1001L))).when(store).list(any(), any(), any());
        call("_preview", OWNER, DISTRICT, Map.of("spec", pdf())).andExpect(status().isOk())
                .andExpect(jsonPath("$.preview.advisory.continueAllowed").value(false))
                .andExpect(jsonPath("$.preview.advisory.suggestions[0].kind").value("SWITCH_FORMAT"));
        create(DISTRICT, key(), pdf(), "acknowledgeLarge", true).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("FORMAT_LIMIT_EXCEEDED"))
                .andExpect(jsonPath("$.Errors[0].params.limit").value("1000"));
        verify(workflow, never()).trigger(any(), any(), any());
    }
}
