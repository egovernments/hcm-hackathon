package org.egov.calendar.web;

import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.repository.SubscriptionRepository.Subscription;
import org.egov.calendar.service.notify.EmailOutbox;
import org.egov.calendar.service.notify.SubscriptionService;
import org.egov.calendar.web.controllers.SubscriptionController;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.util.UUID;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(SubscriptionController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class})
@org.springframework.boot.context.properties.EnableConfigurationProperties(org.egov.calendar.config.CalendarProperties.class)
class SubscriptionControllerTest {

    @Autowired
    private MockMvc mvc;
    @MockBean
    private SubscriptionService subscriptions;
    @MockBean
    private EmailOutbox outbox;

    private static final Subscription SUB = new Subscription(UUID.randomUUID(), "a@example.org", "nigeria/plateau",
            "Nigeria / Plateau <b>", false, "h", 1L, 1L);

    @Test
    void signingUpAlwaysAnswersTheSameWay() throws Exception {
        mvc.perform(post("/v1/subscriptions/_subscribe").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"Subscription\":{\"email\":\"a@example.org\",\"area\":\"Nigeria/Plateau\"}}"))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.message").value(containsString("confirmation link")))
                .andExpect(content().string(not(containsString("a@example.org"))));
    }

    @Test
    void wrongEmailIsA400() throws Exception {
        doThrow(new CustomException("INVALID_EMAIL", "bad")).when(subscriptions).subscribe(any(), any());
        mvc.perform(post("/v1/subscriptions/_subscribe").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"Subscription\":{\"email\":\"x\",\"area\":\"Nigeria\"}}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_EMAIL"));
    }

    @Test
    void openingTheConfirmLinkChangesNothingUntilTheButton() throws Exception {
        when(subscriptions.forConfirm("tok")).thenReturn(SUB);
        mvc.perform(get("/v1/subscriptions/_confirm").param("token", "tok"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("<form method=\"post\">")))
                .andExpect(content().string(containsString("Nigeria / Plateau &lt;b&gt;")));
        verify(subscriptions, never()).confirm(any());
        when(subscriptions.confirm("tok")).thenReturn(SUB);
        mvc.perform(post("/v1/subscriptions/_confirm").param("token", "tok"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("Confirmed")));
    }

    @Test
    void aWrongUnsubscribeLinkIsRefusedAndOneClickWorks() throws Exception {
        mvc.perform(post("/v1/subscriptions/_unsubscribe").param("s", "x").param("t", "y"))
                .andExpect(status().isNotFound());
        when(subscriptions.validUnsubscribeLink("id", "ok")).thenReturn(true);
        mvc.perform(post("/v1/subscriptions/_unsubscribe").param("s", "id").param("t", "ok")
                        .contentType(MediaType.APPLICATION_FORM_URLENCODED).content("List-Unsubscribe=One-Click"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("Unsubscribed")));
        verify(subscriptions).unsubscribe("id", "ok");
    }
}
