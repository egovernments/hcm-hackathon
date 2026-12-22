package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.domain.ClashStatus;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.service.ClashService;
import org.egov.calendar.service.SavedClashService;
import org.egov.calendar.validator.ClashValidator;
import org.egov.calendar.web.controllers.ClashController;
import org.egov.calendar.web.models.ClashDecisionResponse;
import org.egov.calendar.web.models.SavedClash;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(ClashController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class, org.egov.calendar.config.AdminKeyGuard.class})
@EnableConfigurationProperties(CalendarProperties.class)
class SavedClashControllerTest {

    @Autowired
    private MockMvc mvc;

    @MockBean
    private org.egov.calendar.service.auth.AuthService authService;

    @MockBean
    private org.egov.calendar.service.RecheckService recheckService;

    @MockBean
    private ClashService clashService;

    @MockBean
    private SavedClashService savedClashService;

    @Test
    void decisionIsPassedOnAndTheUpdatedClashReturned() throws Exception {
        when(savedClashService.decide(any(), any(), any())).thenReturn(ClashDecisionResponse.builder()
                .clash(SavedClash.builder().id("c1").status(ClashStatus.CONFIRMED_CLASH).build()).build());

        mvc.perform(post("/v1/clash/_decide").contentType(MediaType.APPLICATION_JSON).content("""
                        {"Decision": {"clashId": "c1000000-0000-4000-8000-000000000001", "decision": "MARK_CLASH",
                                      "actingCampaignId": "hcm-demo-smc-r1", "actedBy": "planner@moh"}}"""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.Clash.status").value("CONFIRMED_CLASH"));
    }

    @Test
    void unknownDecisionNameIsA400() throws Exception {
        mvc.perform(post("/v1/clash/_decide").contentType(MediaType.APPLICATION_JSON).content("""
                        {"Decision": {"clashId": "c1", "decision": "DELETE_EVERYTHING", "actingCampaignId": "x"}}"""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST_BODY"))
                .andExpect(jsonPath("$.Errors[0].message").value(org.hamcrest.Matchers.containsString(
                        "'DELETE_EVERYTHING' is not allowed for Decision.decision. Allowed: [MARK_CLASH")));
    }

    @Test
    void emptyBodiesAre400() throws Exception {
        mvc.perform(post("/v1/clash/_decide").contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("MISSING_CLASH_DECISION"));
        mvc.perform(post("/v1/clash/_search").contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("MISSING_SEARCH_CRITERIA"));
    }
}
