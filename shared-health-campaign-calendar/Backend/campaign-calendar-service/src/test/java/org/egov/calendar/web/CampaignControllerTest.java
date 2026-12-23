package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.service.CampaignService;
import org.egov.calendar.web.controllers.CampaignController;
import org.egov.calendar.web.models.CampaignCalendarResponse;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(CampaignController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class})
@EnableConfigurationProperties(CalendarProperties.class)
class CampaignControllerTest {

    private static final String BODY = """
            {"CampaignDetails": {"id": "hcm-1", "tenantId": "mz", "campaignName": "X", "projectType": "SMC",
              "startDate": 1, "endDate": 2, "boundaries": [{"code": "D1", "type": "District"}]}}""";

    @Autowired
    private MockMvc mvc;

    @MockBean
    private org.egov.calendar.service.auth.AuthService authService;

    @MockBean
    private CampaignService campaignService;

    @Test
    void addToCalendarCallsAddOnly() throws Exception {
        when(campaignService.addToCalendar(any(), any(), any())).thenReturn(CampaignCalendarResponse.builder().action("CREATED").build());
        mvc.perform(post("/v1/campaign/addToCalendar").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.action").value("CREATED"));
        verify(campaignService, never()).syncToCalendar(any(), any());
    }

    @Test
    void syncToCalendarCallsSyncOnly() throws Exception {
        when(campaignService.syncToCalendar(any(), any(), any(), any())).thenReturn(CampaignCalendarResponse.builder()
                .action("UPDATED").previousStartDate(1L).previousEndDate(2L).build());
        mvc.perform(post("/v1/campaign/syncToCalendar").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.action").value("UPDATED"))
                .andExpect(jsonPath("$.previousStartDate").value(1));
        verify(campaignService, never()).addToCalendar(any(), any());
    }

    @Test
    void addingTwiceIsA409PointingToSync() throws Exception {
        when(campaignService.addToCalendar(any(), any(), any())).thenThrow(new CustomException("CAMPAIGN_ALREADY_IN_CALENDAR",
                "Campaign hcm-1 is already in the calendar. Use /v1/campaign/syncToCalendar to update it.", HttpStatus.CONFLICT));
        mvc.perform(post("/v1/campaign/addToCalendar").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.Errors[0].code").value("CAMPAIGN_ALREADY_IN_CALENDAR"));
    }

    @Test
    void theOldUpsertPathIsGone() throws Exception {
        // the path now only matches GET /v1/campaign/{id}, so a POST to it is refused
        mvc.perform(post("/v1/campaign/_upsert").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isMethodNotAllowed());
    }

    @Test
    void detailByHcmIdNeedsNoTenant() throws Exception {
        // the calendar is shared: an old link that still carries ?tenantId= works the same
        when(campaignService.detail("hcm-1", null)).thenReturn(
                org.egov.calendar.web.models.CampaignDetailResponse.builder().calendarFilePath("/v1/calendar/campaign/x.ics").build());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/v1/campaign/hcm-1?tenantId=mz"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.calendarFilePath").value("/v1/calendar/campaign/x.ics"));
    }

    @Test
    void emptyBodyIsA400() throws Exception {
        mvc.perform(post("/v1/campaign/syncToCalendar").contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("MISSING_CAMPAIGN_DETAILS"));
    }
}
