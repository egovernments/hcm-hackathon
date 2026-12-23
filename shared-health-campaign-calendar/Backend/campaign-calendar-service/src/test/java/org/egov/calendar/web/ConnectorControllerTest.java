package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.auth.AuthService;
import org.egov.calendar.service.connector.ConnectorService;
import org.egov.calendar.web.controllers.ConnectorController;
import org.egov.calendar.web.models.ConnectorRequest;
import org.egov.calendar.web.models.ConnectorResult;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** GET /v1/connectors and POST /v1/connectors/{platform}/_find and _publish. */
@WebMvcTest(ConnectorController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class})
@EnableConfigurationProperties(CalendarProperties.class)
class ConnectorControllerTest {

    private static final User PARTNER = new User(UUID.randomUUID(), "sub", "p@example.org", "Partner", "Org", 1L, 1L);
    private static final String BODY = """
            {"Connection": {"url": "https://play.im.dhis2.org/dev", "username": "admin", "password": "district"},
             "fromDate": 1735689600000, "programs": [{"id": "P1", "campaignType": "SMC"}]}""";

    @Autowired
    private MockMvc mvc;
    @MockBean
    private ConnectorService connectorService;
    @MockBean
    private AuthService authService;

    @Test
    void listsThePlatforms() throws Exception {
        mvc.perform(get("/v1/connectors"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.Platforms[0].platform").value("COMMCARE"))
                .andExpect(jsonPath("$.Platforms[0].supported").value(false))
                .andExpect(jsonPath("$.Platforms[1].platform").value("DHIS2"))
                .andExpect(jsonPath("$.Platforms[1].supported").value(true));
    }

    @Test
    void findAndPublishNeedASignIn() throws Exception {
        when(authService.required(null)).thenThrow(new CustomException(ErrorCodes.SIGN_IN_REQUIRED, "Sign in with Google first",
                HttpStatus.UNAUTHORIZED));
        mvc.perform(post("/v1/connectors/dhis2/_find").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.Errors[0].code").value("SIGN_IN_REQUIRED"));
        mvc.perform(post("/v1/connectors/dhis2/_publish").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(connectorService);
    }

    @Test
    void findPassesThePlatformTheBodyAndThePartner() throws Exception {
        when(authService.required("Bearer t")).thenReturn(PARTNER);
        when(connectorService.run(eq("dhis2"), any(), eq(true), eq(PARTNER))).thenReturn(ConnectorResult.builder()
                .platform("DHIS2").dryRun(true).programs(1).build());

        mvc.perform(post("/v1/connectors/dhis2/_find").header("Authorization", "Bearer t")
                        .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.platform").value("DHIS2"))
                .andExpect(jsonPath("$.dryRun").value(true));

        ArgumentCaptor<ConnectorRequest> sent = ArgumentCaptor.forClass(ConnectorRequest.class);
        verify(connectorService).run(eq("dhis2"), sent.capture(), eq(true), eq(PARTNER));
        assertThat(sent.getValue().getConnection().getPassword()).isEqualTo("district");
        assertThat(sent.getValue().getPrograms().get(0).getCampaignType()).isEqualTo("SMC");
        assertThat(sent.getValue().getFromDate()).isEqualTo(1735689600000L);
    }

    @Test
    void publishSaves() throws Exception {
        when(authService.required("Bearer t")).thenReturn(PARTNER);
        when(connectorService.run(anyString(), any(), anyBoolean(), any())).thenReturn(ConnectorResult.builder().added(1).build());
        mvc.perform(post("/v1/connectors/dhis2/_publish").header("Authorization", "Bearer t")
                        .contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.added").value(1));
        verify(connectorService).run(eq("dhis2"), any(), eq(false), eq(PARTNER));
    }
}
