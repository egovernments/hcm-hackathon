package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.auth.AuthService;
import org.egov.calendar.web.controllers.AuthController;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.util.UUID;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** GET and POST /v1/auth/me with the organisation type. */
@WebMvcTest(AuthController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class})
@EnableConfigurationProperties(CalendarProperties.class)
class AuthProfileControllerTest {

    private static final User PARTNER = new User(UUID.randomUUID(), "sub", "p@example.org", "Partner", "PSI", 1L, 1L, "NGO");

    @Autowired
    private MockMvc mvc;
    @MockBean
    private AuthService auth;

    @Test
    void meShowsTheOrganisationType() throws Exception {
        when(auth.required("Bearer t")).thenReturn(PARTNER);

        mvc.perform(get("/v1/auth/me").header("Authorization", "Bearer t"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.User.organisation").value("PSI"))
                .andExpect(jsonPath("$.User.organisationType").value("NGO"));
    }

    @Test
    void theTypeAloneCanBeSent() throws Exception {
        when(auth.required("Bearer t")).thenReturn(PARTNER);
        when(auth.updateProfile(eq(PARTNER), isNull(), eq("UN_AGENCY"), isNull())).thenReturn(
                new User(PARTNER.id(), "sub", "p@example.org", "Partner", "PSI", 1L, 1L, "UN_AGENCY"));

        mvc.perform(post("/v1/auth/me").header("Authorization", "Bearer t").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"organisationType\":\"UN_AGENCY\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.User.organisationType").value("UN_AGENCY"));
    }

    @Test
    void usesAreSentAsAListAndShown() throws Exception {
        when(auth.required("Bearer t")).thenReturn(PARTNER);
        when(auth.updateProfile(eq(PARTNER), isNull(), isNull(), eq(java.util.List.of("add", "SEE")))).thenReturn(
                new User(PARTNER.id(), "sub", "p@example.org", "Partner", "PSI", 1L, 1L, "NGO", java.util.List.of("ADD", "SEE")));

        mvc.perform(post("/v1/auth/me").header("Authorization", "Bearer t").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"uses\":[\"add\",\"SEE\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.User.uses[0]").value("ADD"))
                .andExpect(jsonPath("$.User.uses[1]").value("SEE"));
    }

    @Test
    void aSingleCodeIsReadAsAListOfOne() throws Exception {
        when(auth.required("Bearer t")).thenReturn(PARTNER);
        when(auth.updateProfile(eq(PARTNER), isNull(), isNull(), eq(java.util.List.of("plan")))).thenReturn(
                new User(PARTNER.id(), "sub", "p@example.org", "Partner", "PSI", 1L, 1L, "NGO", java.util.List.of("PLAN")));

        mvc.perform(post("/v1/auth/me").header("Authorization", "Bearer t").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"uses\":\"plan\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.User.uses[0]").value("PLAN"));
    }
}
