package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.service.SettingsService;
import org.egov.calendar.web.controllers.SettingsController;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** With no admin key configured, settings cannot be changed at all, whatever header is sent. */
@WebMvcTest(SettingsController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class, org.egov.calendar.config.AdminKeyGuard.class})
@EnableConfigurationProperties(CalendarProperties.class)
class SettingsLockedTest {

    @Autowired
    private MockMvc mvc;

    @MockBean
    private SettingsService settingsService;

    @Test
    void changesAreOffWithoutAConfiguredKey() throws Exception {
        mvc.perform(post("/v1/settings/_update").header("X-Admin-Key", "").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"Settings\":{\"tenantId\":\"mz\",\"checkBoundaryType\":\"District\",\"windowDays\":14}}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.Errors[0].code").value("SETTINGS_CHANGES_OFF"));
    }
}
