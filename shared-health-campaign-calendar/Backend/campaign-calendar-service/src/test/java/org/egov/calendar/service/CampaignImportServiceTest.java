package org.egov.calendar.service;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.CalendarCampaign;
import org.egov.calendar.web.models.CampaignCalendarResponse;
import org.egov.calendar.web.models.CampaignImportResult.Action;
import org.egov.calendar.web.models.ClashCheckResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Adding a file of campaigns: each row on its own. */
class CampaignImportServiceTest {

    private final CampaignService campaigns = mock(CampaignService.class);
    private final ClashService clashes = mock(ClashService.class);
    private final CampaignRepository repository = mock(CampaignRepository.class);
    private final CampaignImportService service = new CampaignImportService(campaigns, clashes,
            new CampaignValidator(new CalendarProperties()), repository, new CalendarProperties());

    @TempDir
    Path dir;

    @BeforeEach
    void setUp() {
        ClashCheckResponse none = ClashCheckResponse.builder().results(List.of()).build();
        CalendarCampaign saved = new CalendarCampaign();
        saved.setId("saved-id");
        when(repository.findIdBySource(anyString(), anyString())).thenReturn(Optional.empty());
        when(clashes.check(any(), any(), anyBoolean())).thenReturn(none);
        when(campaigns.prepare(any(), any())).thenReturn(new CampaignService.Unsaved(StoredCampaign.builder().name("A").campaignType("SMC").build(), null));
        when(campaigns.addToCalendar(any(), any(), any()))
                .thenReturn(CampaignCalendarResponse.builder().campaign(saved).clashCheck(none).build());
    }

    private Path file(String... rows) throws IOException {
        return Files.writeString(dir.resolve("c.csv"),
                "Name,Type,Start,End,Areas,Campaign id\n" + String.join("\n", rows) + "\n");
    }

    private static String row(String name, String id) {
        return name + ",SMC,2027-01-01,2027-01-02,Nigeria / Bassa," + id;
    }

    @Test
    void aWrongRowDoesNotStopTheOthers() throws IOException {
        when(campaigns.addToCalendar(any(), any(), any()))
                .thenThrow(new CustomException(ErrorCodes.AREA_NOT_FOUND, "No such place"))
                .thenReturn(CampaignCalendarResponse.builder().campaign(new CalendarCampaign())
                        .clashCheck(ClashCheckResponse.builder().results(List.of()).build()).build());
        var r = service.importFile(file(row("A", ""), ",,,,,x", row("C", "")), "c.csv", false, null);
        assertThat(r.getResults()).extracting("action").containsExactly(Action.FAILED, Action.FAILED, Action.ADDED);
        assertThat(r.getResults()).extracting("row").containsExactly(2, 3, 4);
        assertThat(r.getAdded()).isEqualTo(1);
        assertThat(r.getFailed()).isEqualTo(2);
    }

    @Test
    void aDryRunSavesNothing() throws IOException {
        var r = service.importFile(file(row("A", "")), "c.csv", true, null);
        assertThat(r.getResults().get(0).getAction()).isEqualTo(Action.WOULD_ADD);
        verify(campaigns, never()).addToCalendar(any(), any(), any());
    }

    @Test
    void aDryRunTellsWhatIsInTheCalendarAlready() throws IOException {
        when(campaigns.isInCalendar(any())).thenReturn(true);
        var r = service.importFile(file(row("A", "")), "c.csv", true, null);
        assertThat(r.getResults().get(0).getAction()).isEqualTo(Action.ALREADY_IN_CALENDAR);
    }

    @Test
    void anotherPartnersIdIsNotReportedAsYourCampaign() throws IOException {
        UUID saved = UUID.randomUUID();
        when(repository.findIdBySource(eq("CSV"), eq("1"))).thenReturn(Optional.of(saved));
        when(repository.findById(saved)).thenReturn(StoredCampaign.builder().id(saved).name("Polio").createdBy(UUID.randomUUID()).build());
        var me = new org.egov.calendar.repository.UserRepository.User(UUID.randomUUID(), "s", "me@example.org", "Me", "Org", 1L, 1L);
        var r = service.importFile(file(row("Polio", "1")), "c.csv", false, me);
        assertThat(r.getResults().get(0).getErrors().get(0).getCode()).isEqualTo(ErrorCodes.INVALID_CAMPAIGN_ID);
    }

    @Test
    void theSameCampaignIsReportedButAnotherWithItsIdIsAnError() throws IOException {
        UUID saved = UUID.randomUUID();
        when(repository.findIdBySource(eq("CSV"), eq("1"))).thenReturn(Optional.of(saved));
        when(repository.findById(saved)).thenReturn(StoredCampaign.builder().id(saved).name("Polio North").build());
        var r = service.importFile(file(row("polio north", "1"), row("Measles South", "1")), "c.csv", false, null);
        assertThat(r.getResults()).extracting("action").containsExactly(Action.ALREADY_IN_CALENDAR, Action.FAILED);
        assertThat(r.getResults().get(1).getErrors().get(0).getCode()).isEqualTo(ErrorCodes.INVALID_CAMPAIGN_ID);
        verify(campaigns, never()).addToCalendar(any(), any(), any());
    }
}
