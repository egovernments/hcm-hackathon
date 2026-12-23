package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.CampaignService;
import org.egov.calendar.service.auth.AuthService;
import org.egov.calendar.web.controllers.CampaignController;
import org.egov.calendar.web.models.CampaignCalendarResponse;
import org.egov.calendar.web.models.CampaignDeleteResponse;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.util.Optional;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** POST /v1/campaign/_delete, and the reason on syncToCalendar. */
@WebMvcTest(CampaignController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class})
@EnableConfigurationProperties(CalendarProperties.class)
class CampaignDeleteControllerTest {

    private static final User PARTNER = new User(UUID.randomUUID(), "sub", "p@example.org", "Partner", "Org", 1L, 1L);

    @Autowired
    private MockMvc mvc;
    @MockBean
    private AuthService authService;
    @MockBean
    private CampaignService campaignService;

    @Test
    void deletePassesTheCampaignThePartnerAndTheReason() throws Exception {
        when(authService.userFrom("Bearer t")).thenReturn(Optional.of(PARTNER));
        when(campaignService.delete(any(), eq("CAL-1"), eq("MANUAL"), eq(PARTNER), eq("Our plans changed")))
                .thenReturn(CampaignDeleteResponse.builder().campaignId("c-1").externalId("CAL-1").removedFlags(2).build());

        mvc.perform(post("/v1/campaign/_delete").header("Authorization", "Bearer t").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"RequestInfo\":{},\"Campaign\":{\"id\":\"CAL-1\",\"sourceSystem\":\"MANUAL\"},"
                                + "\"reason\":\"Our plans changed\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.campaignId").value("c-1"))
                .andExpect(jsonPath("$.removedFlags").value(2));
    }

    @Test
    void someoneElsesCampaignIsA403() throws Exception {
        when(authService.userFrom(any())).thenReturn(Optional.of(PARTNER));
        when(campaignService.delete(any(), any(), any(), any(), any())).thenThrow(new CustomException(ErrorCodes.NOT_YOUR_CAMPAIGN,
                "Only the partner who added this campaign can delete it", HttpStatus.FORBIDDEN));

        mvc.perform(post("/v1/campaign/_delete").header("Authorization", "Bearer t").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"Campaign\":{\"id\":\"CAL-9\"}}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.Errors[0].code").value(ErrorCodes.NOT_YOUR_CAMPAIGN));
    }

    @Test
    void anEmptyBodyStillReachesTheChecks() throws Exception {
        when(authService.userFrom(any())).thenReturn(Optional.empty());
        when(campaignService.delete(any(), isNull(), isNull(), isNull(), isNull())).thenThrow(new CustomException(
                ErrorCodes.SIGN_IN_REQUIRED, "Sign in with Google to delete a campaign you added", HttpStatus.UNAUTHORIZED));

        mvc.perform(post("/v1/campaign/_delete").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.Errors[0].code").value(ErrorCodes.SIGN_IN_REQUIRED));
    }

    @Test
    void syncPassesTheReasonForTheChange() throws Exception {
        when(authService.userFrom("Bearer t")).thenReturn(Optional.of(PARTNER));
        when(campaignService.syncToCalendar(any(), any(), eq(PARTNER), eq("Delivering it together with another campaign")))
                .thenReturn(CampaignCalendarResponse.builder().action("UPDATED").build());

        mvc.perform(post("/v1/campaign/syncToCalendar").header("Authorization", "Bearer t").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"RequestInfo\":{},\"CampaignDetails\":{\"id\":\"CAL-1\"},"
                                + "\"reason\":\"Delivering it together with another campaign\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.action").value("UPDATED"));
        verify(campaignService).syncToCalendar(any(), any(), eq(PARTNER), eq("Delivering it together with another campaign"));
    }
}
