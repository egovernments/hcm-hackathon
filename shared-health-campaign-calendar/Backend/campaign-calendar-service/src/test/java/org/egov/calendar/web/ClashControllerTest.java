package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.service.ClashService;
import org.egov.calendar.web.controllers.ClashController;
import org.egov.calendar.web.models.ClashCheckResponse;
import org.egov.calendar.web.models.ClashSummary;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(ClashController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class, org.egov.calendar.config.AdminKeyGuard.class})
@EnableConfigurationProperties(CalendarProperties.class)
class ClashControllerTest {

    private static final String BODY = """
            {"CampaignDetails": {"tenantId": "mz", "projectType": "SMC", "startDate": 1, "endDate": 2,
              "boundaries": [{"code": "MZ_NAMPULA_MOMA", "type": "District"}],
              "somethingHcmSends": {"nested": true}}}""";

    @Autowired
    private MockMvc mvc;

    @MockBean
    private org.egov.calendar.service.auth.AuthService authService;

    @MockBean
    private org.egov.calendar.service.RecheckService recheckService;

    @MockBean
    private ClashService clashService;

    @MockBean
    private org.egov.calendar.service.SavedClashService savedClashService;

    @Test
    void worksWithoutRequestInfoOrTokenAndIgnoresUnknownFields() throws Exception {
        when(clashService.check(any(), any())).thenReturn(ClashCheckResponse.builder()
                .summary(ClashSummary.builder().build()).results(List.of()).build());

        mvc.perform(post("/v1/clash/_check").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.total").value(0));
        verify(clashService).check(eq(null), any());
    }

    @Test
    void marksThePartnersOwnCampaigns_andAnExpiredSignInIsNobody() throws Exception {
        when(clashService.check(any(), any())).thenReturn(ClashCheckResponse.builder().results(List.of()).build());
        when(authService.userFrom("Bearer mine")).thenReturn(java.util.Optional.of(new org.egov.calendar.repository.UserRepository.User(
                java.util.UUID.randomUUID(), "g", "me@example.org", "Me", "Org", 0L, 0L, null)));
        when(authService.userFrom("Bearer old")).thenThrow(new org.egov.calendar.exception.CustomException("AUTH_TOKEN_INVALID", "expired"));
        mvc.perform(post("/v1/clash/_check").header("Authorization", "Bearer mine").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isOk());
        verify(clashService).markOwn(any(), eq("me@example.org"));
        mvc.perform(post("/v1/clash/_check").header("Authorization", "Bearer old").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isOk());
    }

    @Test
    void explainIsStillAcceptedAndChangesNothing() throws Exception {
        when(clashService.check(any(), any())).thenReturn(ClashCheckResponse.builder().build());
        mvc.perform(post("/v1/clash/_check?explain=true").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isOk());
        verify(clashService).check(any(), any());
    }

    @Test
    void validationErrorsUseTheDigitErrorShape() throws Exception {
        when(clashService.check(any(), any()))
                .thenThrow(new CustomException("INVALID_DATES", "CampaignDetails.endDate must not be before startDate"));

        mvc.perform(post("/v1/clash/_check").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.ResponseInfo.status").value("failed"))
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_DATES"));
    }

    @Test
    void malformedJsonIsA400() throws Exception {
        mvc.perform(post("/v1/clash/_check").contentType(MediaType.APPLICATION_JSON).content("{not json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_REQUEST_BODY"));
    }

    @Test
    void emptyBodyIsA400() throws Exception {
        mvc.perform(post("/v1/clash/_check").contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("MISSING_CAMPAIGN_DETAILS"));
    }

    @Test
    void badExplainValueIsA400() throws Exception {
        mvc.perform(post("/v1/clash/_check?explain=maybe").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_PARAMETER"));
    }

    @Test
    void wrongMethodAndMediaTypeAreReported() throws Exception {
        mvc.perform(get("/v1/clash/_check")).andExpect(status().isMethodNotAllowed())
                .andExpect(jsonPath("$.Errors[0].code").value("METHOD_NOT_ALLOWED"));
        mvc.perform(post("/v1/clash/_check").contentType(MediaType.TEXT_PLAIN).content("x"))
                .andExpect(status().isUnsupportedMediaType());
    }

    @Test
    void databaseErrorsDoNotLeakDetails() throws Exception {
        when(clashService.check(any(), any()))
                .thenThrow(new DataAccessResourceFailureException("connection refused to 10.0.0.5:5432"));

        mvc.perform(post("/v1/clash/_check").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.Errors[0].code").value("DATABASE_ERROR"))
                .andExpect(jsonPath("$.Errors[0].message").value("The calendar database could not complete the request"));
    }

    @Test
    void corsAllowsTheWorkbenchOrigin() throws Exception {
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options("/v1/clash/_check")
                        .header("Origin", "https://console.example.org")
                        .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isOk());
    }
}
