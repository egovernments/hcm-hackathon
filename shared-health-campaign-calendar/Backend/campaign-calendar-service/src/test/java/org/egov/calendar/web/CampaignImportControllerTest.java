package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.service.CampaignImportService;
import org.egov.calendar.service.auth.AuthService;
import org.egov.calendar.web.controllers.CampaignImportController;
import org.egov.calendar.web.models.CampaignImportResult;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(CampaignImportController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class})
@EnableConfigurationProperties(CalendarProperties.class)
class CampaignImportControllerTest {

    @Autowired
    private MockMvc mvc;

    @MockBean
    private AuthService authService;

    @MockBean
    private CampaignImportService importService;

    @Test
    void passesTheFileOn() throws Exception {
        when(importService.importFile(any(), eq("c.csv"), eq(true), any()))
                .thenReturn(CampaignImportResult.builder().dryRun(true).rows(1).results(List.of()).build());
        mvc.perform(multipart("/v1/campaign/_import").file(new MockMultipartFile("file", "c.csv", "text/csv", "x".getBytes()))
                        .param("dryRun", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rows").value(1));
    }

    @Test
    void validateOnlyChecksTheFile() throws Exception {
        when(importService.importFile(any(), eq("c.csv"), eq(true), any()))
                .thenReturn(CampaignImportResult.builder().dryRun(true).rows(1).results(List.of()).build());
        mvc.perform(multipart("/v1/campaign/_validate").file(new MockMultipartFile("file", "c.csv", "text/csv", "x".getBytes())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.dryRun").value(true));
    }

    @Test
    void anEmptyOrLargeFileIsRefused() throws Exception {
        for (int size : new int[]{0, 2 * 1024 * 1024 + 1}) {
            mvc.perform(multipart("/v1/campaign/_import").file(new MockMultipartFile("file", "c.csv", "text/csv", new byte[size])))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.Errors[0].code").value("INVALID_CAMPAIGN_FILE"));
        }
        verifyNoInteractions(importService);
    }

    @Test
    void givesATemplate() throws Exception {
        mvc.perform(get("/v1/campaign/import-template.csv")).andExpect(status().isOk())
                .andExpect(content().string(containsString("Campaign name,Campaign type")));
    }
}
