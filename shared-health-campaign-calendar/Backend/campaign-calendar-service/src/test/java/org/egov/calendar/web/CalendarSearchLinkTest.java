package org.egov.calendar.web;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.config.WebConfig;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.exception.GlobalExceptionHandler;
import org.egov.calendar.service.CalendarFileService;
import org.egov.calendar.web.controllers.CalendarController;
import org.egov.calendar.web.models.CampaignSearchCriteria;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** GET /v1/calendar/campaigns.ics: the search filters as link parameters. */
@WebMvcTest(CalendarController.class)
@Import({GlobalExceptionHandler.class, WebConfig.class})
@EnableConfigurationProperties(CalendarProperties.class)
class CalendarSearchLinkTest {

    @Autowired
    private MockMvc mvc;

    @MockBean
    private CalendarFileService calendarFileService;

    @Test
    void repeatedParametersBecomeTheSearchFilters() throws Exception {
        when(calendarFileService.searchFile(any())).thenReturn(
                new CalendarFileService.CalendarFile("campaigns-Nigeria.ics", "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"));

        mvc.perform(get("/v1/calendar/campaigns.ics")
                        .param("text", "polio Kano")
                        .param("countries", "Nigeria", "Chad")
                        .param("projectTypes", "POLIO")
                        .param("sourceSystems", "HCM", "DHIS2")
                        .param("organisations", "Catholic Relief Services")
                        .param("status", "PLANNED")
                        .param("fromDate", "1798761600000"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", containsString("text/calendar")))
                .andExpect(header().string("Content-Disposition", containsString("attachment")))
                .andExpect(header().string("Content-Disposition", containsString("campaigns-Nigeria.ics")));

        ArgumentCaptor<CampaignSearchCriteria> c = ArgumentCaptor.forClass(CampaignSearchCriteria.class);
        verify(calendarFileService).searchFile(c.capture());
        assertThat(c.getValue().getText()).isEqualTo("polio Kano");
        assertThat(c.getValue().getCountries()).containsExactly("Nigeria", "Chad");
        assertThat(c.getValue().getProjectTypes()).containsExactly("POLIO");
        assertThat(c.getValue().getSourceSystems()).containsExactly("HCM", "DHIS2");
        assertThat(c.getValue().getOrganisations()).containsExactly("Catholic Relief Services");
        assertThat(c.getValue().getStatus()).isEqualTo("PLANNED");
        assertThat(c.getValue().getFromDate()).isEqualTo(1798761600000L);
        assertThat(c.getValue().getMine()).isNull();
    }

    @Test
    void noParametersMeansEveryCampaign() throws Exception {
        when(calendarFileService.searchFile(any())).thenReturn(new CalendarFileService.CalendarFile("campaigns.ics", "BEGIN:VCALENDAR"));

        mvc.perform(get("/v1/calendar/campaigns.ics")).andExpect(status().isOk());
    }

    @Test
    void aBadSearchIsA400WithItsCode() throws Exception {
        when(calendarFileService.searchFile(any())).thenThrow(
                new CustomException(ErrorCodes.INVALID_FIELD_LENGTH, "SearchCriteria.text must be at most 200 characters"));

        mvc.perform(get("/v1/calendar/campaigns.ics").param("text", "x"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value(ErrorCodes.INVALID_FIELD_LENGTH));
    }

    @Test
    void aDateThatIsNotANumberIsA400() throws Exception {
        mvc.perform(get("/v1/calendar/campaigns.ics").param("fromDate", "2027-01-01"))
                .andExpect(status().isBadRequest());
    }
}
