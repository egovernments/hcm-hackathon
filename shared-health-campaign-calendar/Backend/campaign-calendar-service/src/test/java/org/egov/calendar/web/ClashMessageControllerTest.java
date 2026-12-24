package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.auth.AuthService;
import org.egov.calendar.service.notify.OwnerMessageService;
import org.egov.calendar.web.controllers.ClashMessageController;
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
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(ClashMessageController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class})
@EnableConfigurationProperties(CalendarProperties.class)
class ClashMessageControllerTest {

    private static final String BODY = """
            {"CampaignDetails": {"projectType": "POLIO"},
             "Message": {"otherCampaignId": "o1", "note": "Hello", "shareCampaign": true, "shareContact": true}}""";

    @Autowired
    private MockMvc mvc;
    @MockBean
    private AuthService auth;
    @MockBean
    private OwnerMessageService messages;

    @Test
    void sendsForTheSignedInPartner() throws Exception {
        User user = new User(UUID.randomUUID(), "s", "a@example.org", "A", "Org", 1L, 1L, "NGO", List.of());
        when(auth.required("Bearer t")).thenReturn(user);
        when(messages.send(eq(user), any(), argThat(m -> m.isShareCampaign() && m.isShareContact() && "Hello".equals(m.getNote()))))
                .thenReturn("Other Org");
        mvc.perform(post("/v1/clash/_message").header("Authorization", "Bearer t").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.status").value("QUEUED"))
                .andExpect(jsonPath("$.organisationName").value("Other Org"));
    }

    @Test
    void needsSignIn() throws Exception {
        when(auth.required(any())).thenThrow(new CustomException(ErrorCodes.SIGN_IN_REQUIRED, "Sign in", HttpStatus.UNAUTHORIZED));
        mvc.perform(post("/v1/clash/_message").contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.Errors[0].code").value("SIGN_IN_REQUIRED"));
        verifyNoInteractions(messages);
    }
}
