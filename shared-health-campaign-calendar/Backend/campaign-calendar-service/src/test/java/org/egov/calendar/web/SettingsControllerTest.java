package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.service.SettingsService;
import org.egov.calendar.web.controllers.SettingsController;
import org.egov.calendar.web.models.SettingsResponse;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(SettingsController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class, org.egov.calendar.config.AdminKeyGuard.class})
@EnableConfigurationProperties(CalendarProperties.class)
@TestPropertySource(properties = "calendar.admin-key=s3cret")
class SettingsControllerTest {

    private static final String UPDATE = """
            {"Settings": {"tenantId": "mz", "checkBoundaryType": "District", "windowDays": 14}}""";

    @Autowired
    private MockMvc mvc;

    @MockBean
    private SettingsService settingsService;

    @Test
    void readingNeedsNoKey() throws Exception {
        when(settingsService.get(any(), any())).thenReturn(SettingsResponse.builder().build());
        mvc.perform(post("/v1/settings/_search").contentType(MediaType.APPLICATION_JSON).content("{\"tenantId\":\"mz\"}"))
                .andExpect(status().isOk());
    }

    @Test
    void changingWithoutTheKeyIsRefused() throws Exception {
        mvc.perform(post("/v1/settings/_update").contentType(MediaType.APPLICATION_JSON).content(UPDATE))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.Errors[0].code").value("ADMIN_KEY_REQUIRED"));
        mvc.perform(post("/v1/settings/pairs/_add").header("X-Admin-Key", "wrong").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"CombinablePair\":{\"tenantId\":\"mz\",\"typeA\":\"A\",\"typeB\":\"B\"}}"))
                .andExpect(status().isUnauthorized());
        verify(settingsService, never()).update(any(), any());
        verify(settingsService, never()).addPair(any(), any());
    }

    @Test
    void changingWithTheKeyWorks() throws Exception {
        when(settingsService.update(any(), any())).thenReturn(SettingsResponse.builder().build());
        mvc.perform(post("/v1/settings/_update").header("X-Admin-Key", "s3cret").contentType(MediaType.APPLICATION_JSON).content(UPDATE))
                .andExpect(status().isOk());
    }
}
