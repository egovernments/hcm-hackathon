package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.service.mdms.MasterLists;
import org.egov.calendar.web.controllers.MasterListController;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Asked and answered like DIGIT MDMS's /mdms-v2/v1/_search, from the calendar's own database. */
@WebMvcTest(MasterListController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class, org.egov.calendar.config.AdminKeyGuard.class})
@EnableConfigurationProperties(CalendarProperties.class)
class MasterListControllerTest {

    @Autowired
    private MockMvc mvc;

    @MockBean
    private MasterLists masterLists;

    @MockBean
    private org.egov.calendar.service.auth.AuthService authService;

    @Test
    void answersInMdmsShape_listsWithNoRecordsAreLeftOut() throws Exception {
        when(masterLists.list(anyString(), anyString(), anyString())).thenReturn(List.of());
        when(masterLists.list("kb", "campaign-calendar", "Languages"))
                .thenReturn(List.of(Map.of("code", "en", "name", "English", "active", true)));

        mvc.perform(post("/v1/mdms/_search").contentType(MediaType.APPLICATION_JSON).content("""
                        {"RequestInfo": {}, "MdmsCriteria": {"tenantId": "kb", "moduleDetails": [{"moduleName": "campaign-calendar",
                          "masterDetails": [{"name": "Languages"}, {"name": "Stages"}]}]}}"""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.MdmsRes['campaign-calendar'].Languages[0].code").value("en"))
                .andExpect(jsonPath("$.MdmsRes['campaign-calendar'].Stages").doesNotExist());
    }

    @Test
    void withoutATenantTheCalendarsTenantIsUsed() throws Exception {
        when(masterLists.tenantId()).thenReturn("kb");
        when(masterLists.list("kb", "campaign-calendar", "Languages")).thenReturn(List.of(Map.of("code", "en")));

        mvc.perform(post("/v1/mdms/_search").contentType(MediaType.APPLICATION_JSON).content("""
                        {"MdmsCriteria": {"moduleDetails": [{"moduleName": "campaign-calendar", "masterDetails": [{"name": "Languages"}]}]}}"""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.MdmsRes['campaign-calendar'].Languages[0].code").value("en"));
    }

    @Test
    void criteriaAreRequired() throws Exception {
        mvc.perform(post("/v1/mdms/_search").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_FILTER"));
    }

    @Test
    void atMost20ListsAtATime() throws Exception {
        StringBuilder names = new StringBuilder();
        for (int i = 0; i < 21; i++) {
            names.append(i == 0 ? "" : ",").append("{\"name\": \"L").append(i).append("\"}");
        }
        mvc.perform(post("/v1/mdms/_search").contentType(MediaType.APPLICATION_JSON).content(
                        "{\"MdmsCriteria\": {\"tenantId\": \"kb\", \"moduleDetails\": [{\"moduleName\": \"campaign-calendar\", \"masterDetails\": [" + names + "]}]}}"))
                .andExpect(status().isBadRequest());
    }
}
