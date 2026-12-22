package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.service.audit.AuditLog;
import org.egov.calendar.web.controllers.AuditController;
import org.egov.calendar.web.models.AuditEntry;
import org.egov.calendar.web.models.AuditSearchResponse;
import org.egov.calendar.web.models.CampaignHistoryItem;
import org.egov.calendar.web.models.CampaignHistoryResponse;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(AuditController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class})
@EnableConfigurationProperties(CalendarProperties.class)
class AuditControllerTest {

    @Autowired
    private MockMvc mvc;

    @MockBean
    private AuditLog auditLog;

    @Test
    void searchReturnsTheEntriesWithoutSignIn() throws Exception {
        when(auditLog.search(any(), any())).thenReturn(AuditSearchResponse.builder()
                .auditEntries(List.of(AuditEntry.builder().id(7L).entityType("CAMPAIGN").entityId("a-1").action("UPDATED")
                        .changes(Map.of("ownerEmail", Map.of("changed", true))).actorKind("HCM").country("default").time(1L).build()))
                .totalCount(1L).build());
        mvc.perform(post("/v1/audit/_search").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"SearchCriteria\": {\"entityType\": \"CAMPAIGN\", \"entityId\": \"hcm-1\", \"limit\": 10}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.AuditEntries[0].action").value("UPDATED"))
                .andExpect(jsonPath("$.AuditEntries[0].changes.ownerEmail.changed").value(true))
                .andExpect(jsonPath("$.totalCount").value(1));
    }

    @Test
    void searchWithoutABodyIsRefused() throws Exception {
        mvc.perform(post("/v1/audit/_search").contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("MISSING_SEARCH_CRITERIA"));
        verify(auditLog, never()).search(any(), any());
    }

    @Test
    void validationErrorsUseTheErrorsList() throws Exception {
        when(auditLog.search(any(), any())).thenThrow(new CustomException(Map.of("INVALID_ENTITY_TYPE", "bad type")));
        mvc.perform(post("/v1/audit/_search").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"SearchCriteria\": {\"entityType\": \"BOAT\"}}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.ResponseInfo.status").value("failed"))
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_ENTITY_TYPE"));
    }

    @Test
    void campaignHistoryTakesTheIdSourceAndLimit() throws Exception {
        when(auditLog.campaignHistory(eq("dhis2-1"), eq("DHIS2"), eq(20))).thenReturn(CampaignHistoryResponse.builder()
                .campaignId("a-1").history(List.of(CampaignHistoryItem.builder().kind("FLAG").action("FOUND").time(2L).build(),
                        CampaignHistoryItem.builder().kind("CAMPAIGN").action("CREATED").time(1L).build()))
                .totalCount(2L).build());
        mvc.perform(get("/v1/campaign/dhis2-1/history").param("sourceSystem", "DHIS2").param("limit", "20"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.History[0].kind").value("FLAG"))
                .andExpect(jsonPath("$.History[1].action").value("CREATED"))
                .andExpect(jsonPath("$.History[0].actedBy").doesNotExist());
    }

    @Test
    void historyOfAnUnknownCampaignIs404() throws Exception {
        when(auditLog.campaignHistory(eq("nope"), isNull(), isNull())).thenThrow(
                new CustomException("CAMPAIGN_NOT_FOUND", "No campaign with id nope", HttpStatus.NOT_FOUND));
        mvc.perform(get("/v1/campaign/nope/history"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.Errors[0].code").value("CAMPAIGN_NOT_FOUND"));
    }

    @Test
    void aLimitThatIsNotANumberIsRefused() throws Exception {
        mvc.perform(get("/v1/campaign/a-1/history").param("limit", "ten"))
                .andExpect(status().isBadRequest());
        verify(auditLog, never()).campaignHistory(any(), any(), any());
    }
}
