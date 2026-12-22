package org.egov.calendar.service;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.ClashRepository;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.CampaignSearchCriteria;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** The calendar file for a search: the calendar's current filters as one .ics. */
class CalendarSearchFileTest {

    private final CampaignRepository campaigns = mock(CampaignRepository.class);
    private final ClashRepository clashes = mock(ClashRepository.class);
    private final TelemetryService telemetry = mock(TelemetryService.class);
    private final ClashRuleRepository rules = mock(ClashRuleRepository.class);
    private final CalendarProperties properties = new CalendarProperties();
    private final CalendarFileService service = new CalendarFileService(campaigns, clashes, rules,
            properties, telemetry, mock(CampaignLookup.class), new CampaignValidator(properties));

    @org.junit.jupiter.api.BeforeEach
    void setUp() {
        when(rules.findSetting(any())).thenReturn(new org.egov.calendar.domain.ClashSetting("default", "District", 14));
    }

    private static StoredCampaign polio() {
        long start = LocalDate.of(2027, 2, 3).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
        return StoredCampaign.builder().id(UUID.randomUUID()).name("Polio NID - Nampula").sourceSystem("HCM")
                .externalId("HCM-1").projectType("POLIO").campaignType("POLIO").status("PLANNED").countryKey("mozambique")
                .organisationName("Ministry of Health").startDate(start).endDate(start + 6 * 86_400_000L - 1)
                .lastModifiedTime(1L).createdTime(1L).build();
    }

    @Test
    void theMatchingCampaignsBecomeOneFileNamedAfterTheFilters() {
        StoredCampaign c = polio();
        when(campaigns.searchForFeed(any(), anyInt())).thenReturn(List.of(c));
        CampaignSearchCriteria criteria = CampaignSearchCriteria.builder()
                .countries(List.of("Mozambique")).projectTypes(List.of("POLIO")).build();

        CalendarFileService.CalendarFile file = service.searchFile(criteria);

        assertThat(file.fileName()).isEqualTo("campaigns-Mozambique-POLIO.ics");
        assertThat(file.content()).startsWith("BEGIN:VCALENDAR").contains("X-WR-CALNAME:Health campaigns - Mozambique\\, POLIO")
                .contains("Polio NID - Nampula").contains("DTSTART;VALUE=DATE:20270203");
        verify(campaigns).searchForFeed(criteria, properties.getFeed().getMaxCampaigns());
        verify(telemetry).recordQuietly(eq("mozambique"), eq(TelemetryService.CALENDAR_FEED_FETCHED), any(), any());
    }

    @Test
    void withoutFromDateOldCampaignsAreLeftOutAndMineIsIgnored() {
        when(campaigns.searchForFeed(any(), anyInt())).thenReturn(List.of());
        CampaignSearchCriteria criteria = CampaignSearchCriteria.builder().mine(true).addedBy(UUID.randomUUID()).build();
        long before = System.currentTimeMillis() - properties.getFeed().getPastDays() * ClashRuleEngine.DAY_MS;

        CalendarFileService.CalendarFile file = service.searchFile(criteria);

        ArgumentCaptor<CampaignSearchCriteria> used = ArgumentCaptor.forClass(CampaignSearchCriteria.class);
        verify(campaigns).searchForFeed(used.capture(), anyInt());
        assertThat(used.getValue().getFromDate()).isBetween(before, System.currentTimeMillis());
        assertThat(used.getValue().getMine()).isNull();
        assertThat(used.getValue().getAddedBy()).isNull();
        assertThat(file.fileName()).isEqualTo("campaigns.ics");
        assertThat(file.content()).contains("X-WR-CALNAME:Health campaigns");
    }

    @Test
    void aGivenFromDateIsKept() {
        when(campaigns.searchForFeed(any(), anyInt())).thenReturn(List.of());
        CampaignSearchCriteria criteria = CampaignSearchCriteria.builder().fromDate(5L).build();

        service.searchFile(criteria);

        assertThat(criteria.getFromDate()).isEqualTo(5L);
    }

    @Test
    void aBadSearchIsRefusedBeforeAnyQuery() {
        CampaignSearchCriteria criteria = CampaignSearchCriteria.builder().text("x".repeat(500)).build();

        assertThatThrownBy(() -> service.searchFile(criteria)).isInstanceOf(CustomException.class);
        verify(campaigns, never()).searchForFeed(any(), anyInt());
    }

    @Test
    void theLabelListsTheFiltersOnceAndStaysShort() {
        assertThat(CalendarFileService.searchLabel(CampaignSearchCriteria.builder()
                .country("Nigeria").countries(List.of("Nigeria", "Chad")).organisations(List.of("CRS")).text("polio").build()))
                .isEqualTo("Nigeria, Chad, CRS, polio");
        assertThat(CalendarFileService.searchLabel(new CampaignSearchCriteria())).isEmpty();
        assertThat(CalendarFileService.searchLabel(CampaignSearchCriteria.builder().text("y".repeat(200)).build()))
                .hasSize(80);
    }
}
