package org.egov.calendar.service.connector;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.CampaignTypeRepository.CampaignTypeRow;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.CampaignService;
import org.egov.calendar.service.CampaignTypeService;
import org.egov.calendar.service.ClashService;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.CalendarCampaign;
import org.egov.calendar.web.models.CampaignCalendarResponse;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.ClashCheckResponse;
import org.egov.calendar.web.models.ConnectorRequest;
import org.egov.calendar.web.models.ConnectorResult;
import org.egov.calendar.web.models.ConnectorResult.Action;
import org.egov.calendar.web.models.ConnectorResult.Candidate;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.net.URI;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** Programs from DHIS2 become campaigns: places, dates, type, and the same checks as any partner campaign. */
class ConnectorServiceTest {

    private static final User PARTNER = new User(UUID.randomUUID(), "sub", "p@example.org", "Partner", "Org", 1L, 1L);
    private static final String URL = "https://play.im.dhis2.org/dev";

    private final Dhis2Client dhis2 = mock(Dhis2Client.class);
    private final CampaignService campaignService = mock(CampaignService.class);
    private final ClashService clashService = mock(ClashService.class);
    private final CampaignTypeService types = mock(CampaignTypeService.class);
    private final CampaignValidator validator = mock(CampaignValidator.class);
    private final CampaignRepository campaigns = mock(CampaignRepository.class);
    private final AreaRepository areas = mock(AreaRepository.class);
    private final CalendarProperties properties = new CalendarProperties();
    private ConnectorService service;

    @BeforeEach
    void setUp() {
        properties.getConnectors().setAllowPrivateAddresses(true); // no name lookup in a unit test
        service = new ConnectorService(dhis2, campaignService, clashService, types, validator, campaigns, areas, properties);
        when(types.all()).thenReturn(List.of(
                new CampaignTypeRow("SMC", "SMC", List.of("SMC"), "MALARIA"),
                new CampaignTypeRow("BEDNET", "Bednets", List.of("BEDNET", "LLIN"), "MALARIA"),
                new CampaignTypeRow("IRS", "IRS", List.of("IRS"), "MALARIA"),
                new CampaignTypeRow("POLIO", "Polio", List.of("POLIO"), "POLIO")));
        when(types.find(anyString())).thenAnswer(a -> switch (CampaignTypeService.key(a.getArgument(0))) {
            case "SMC" -> new CampaignTypeService.Resolved("SMC", "SMC", true);
            case "LLIN", "BEDNET" -> new CampaignTypeService.Resolved("BEDNET", "Bednets", true);
            case "POLIO" -> new CampaignTypeService.Resolved("POLIO", "Polio", true);
            default -> null;
        });
        when(types.diseaseOf("SMC")).thenReturn("MALARIA");
        when(types.diseaseOf("BEDNET")).thenReturn("MALARIA");
        when(types.diseaseOf("POLIO")).thenReturn("POLIO");
        when(dhis2.signIn(any(), anyString())).thenReturn(new Dhis2Client.Server("DHIS 2 Demo - Sierra Leone", "2.44"));
        when(dhis2.orgUnitsUpTo(any(), anyString(), eq(2))).thenReturn(Map.of(
                "SL", new Dhis2Client.OrgUnit("SL", "Sierra Leone", 1),
                "BO", new Dhis2Client.OrgUnit("BO", "Bo", 2),
                "KE", new Dhis2Client.OrgUnit("KE", "Kenema", 2)));
        when(dhis2.eventDays(any(), anyString(), anyString(), any(), any())).thenReturn(Optional.of(
                new Dhis2Client.EventDays(LocalDate.of(2025, 3, 1), LocalDate.of(2025, 3, 20))));
        when(areas.countryExists("sierra leone")).thenReturn(true);
        when(campaigns.findIdBySource(anyString(), anyString())).thenReturn(Optional.empty());
        when(campaignService.prepare(any(), any())).thenAnswer(a -> new CampaignService.Unsaved(StoredCampaign.builder()
                .name(((CampaignDetails) a.getArgument(0)).getCampaignName()).campaignType("X").build(), null));
        when(clashService.check(isNull(), any(), eq(false))).thenReturn(ClashCheckResponse.builder().results(List.of()).build());
    }

    private static Dhis2Client.Program program(String id, String name, String... paths) {
        return new Dhis2Client.Program(id, name, "WITHOUT_REGISTRATION",
                java.util.Arrays.stream(paths).map(p -> new Dhis2Client.OrgUnitRef(p.substring(p.lastIndexOf('/') + 1), p, 4)).toList());
    }

    private static ConnectorRequest request(ConnectorRequest.Program... programs) {
        return ConnectorRequest.builder()
                .connection(ConnectorRequest.Connection.builder().url(URL).username("admin").password("district").build())
                .programs(programs.length == 0 ? null : List.of(programs))
                .build();
    }

    @Test
    void findRollsPlacesUpToDistrictsAndTellsWhatWouldHappen() {
        when(dhis2.programs(any(), anyString(), isNull())).thenReturn(List.of(
                program("P1", "SMC round 1", "/SL/BO/CH1/F1", "/SL/BO/CH2/F2", "/SL/KE/CH3/F3"),
                program("P2", "Malaria testing and surveillance", "/SL/BO/CH1/F1"),
                program("P3", "Information Campaign", "/SL/KE/CH3/F3"),
                program("P4", "Polio NID", "/SL/KE/CH3/F3")));

        ConnectorResult r = service.run("dhis2", request(), true, PARTNER);

        assertThat(r.isDryRun()).isTrue();
        assertThat(r.getServer().getName()).isEqualTo("DHIS 2 Demo - Sierra Leone");
        Candidate info = byId(r, "P3");
        Candidate malaria = byId(r, "P2");
        Candidate polio = byId(r, "P4");
        Candidate smc = byId(r, "P1");
        assertThat(smc.getAction()).isEqualTo(Action.WOULD_ADD);
        assertThat(smc.getCampaignType()).isEqualTo("SMC");
        assertThat(smc.getDisease()).isEqualTo("MALARIA");
        assertThat(smc.getAreas()).containsExactly(List.of("Sierra Leone", "Bo"), List.of("Sierra Leone", "Kenema"));
        assertThat(smc.getFlags()).isZero();
        assertThat(smc.getExternalId()).startsWith("DHIS2-");
        assertThat(smc.getStartDate()).isEqualTo(LocalDate.of(2025, 3, 1).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli());
        assertThat(malaria.getAction()).isEqualTo(Action.NEEDS_TYPE);
        assertThat(malaria.getDisease()).isEqualTo("MALARIA");
        assertThat(malaria.getTypeChoices()).containsExactly("SMC", "BEDNET", "IRS");
        assertThat(polio.getCampaignType()).isEqualTo("POLIO");
        assertThat(info.getAction()).isEqualTo(Action.NEEDS_TYPE);
        assertThat(info.getTypeChoices()).containsExactly("SMC", "BEDNET", "IRS", "POLIO");
        assertThat(r.getNeedsChoice()).isEqualTo(2);
        verify(campaignService, never()).addToCalendar(any(), any(), any());
    }

    @Test
    void publishAddsThePickedProgramsWithThePartnersChoices() {
        when(dhis2.programs(any(), anyString(), any())).thenReturn(List.of(
                program("P2", "Malaria testing and surveillance", "/SL/BO/CH1/F1")));
        when(campaignService.addToCalendar(isNull(), any(), eq(PARTNER))).thenReturn(CampaignCalendarResponse.builder()
                .campaign(CalendarCampaign.builder().id("c-1").build())
                .clashCheck(ClashCheckResponse.builder().results(List.of()).build()).build());

        long start = LocalDate.of(2025, 6, 1).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli();
        long end = LocalDate.of(2025, 6, 5).atStartOfDay(java.time.ZoneOffset.UTC).toInstant().toEpochMilli();
        ConnectorResult r = service.run("DHIS2", request(ConnectorRequest.Program.builder().id("P2").campaignType("llin")
                .campaignName("Bo bednets 2025").startDate(start).endDate(end).build()), false, PARTNER);

        ArgumentCaptor<CampaignDetails> sent = ArgumentCaptor.forClass(CampaignDetails.class);
        verify(campaignService).addToCalendar(isNull(), sent.capture(), eq(PARTNER));
        CampaignDetails d = sent.getValue();
        assertThat(d.getSourceSystem()).isEqualTo("DHIS2");
        assertThat(d.getProjectType()).isEqualTo("BEDNET");
        assertThat(d.getCampaignName()).isEqualTo("Bo bednets 2025");
        assertThat(d.getStartDate()).isEqualTo(start);
        assertThat(d.getEndDate()).isEqualTo(end + 86_400_000L - 1);
        assertThat(d.getAreas().get(0).getPath()).containsExactly("Sierra Leone", "Bo");
        assertThat(d.getBoundaries()).isNull();
        assertThat(r.getAdded()).isEqualTo(1);
        assertThat(byId(r, "P2").getCampaignId()).isEqualTo("c-1");
        verify(dhis2, never()).eventDays(any(), anyString(), anyString(), any(), any()); // the partner gave the dates
        verify(dhis2).programs(any(URI.class), eq("Basic YWRtaW46ZGlzdHJpY3Q="), eq(java.util.Set.of("P2")));
    }

    @Test
    void aCountryWithoutAnAreaListIsComparedByDhis2Ids() {
        when(areas.countryExists("sierra leone")).thenReturn(false);
        when(dhis2.programs(any(), anyString(), any())).thenReturn(List.of(program("P1", "SMC round 1", "/SL/BO/CH1/F1")));
        when(campaignService.addToCalendar(isNull(), any(), eq(PARTNER))).thenReturn(CampaignCalendarResponse.builder()
                .campaign(CalendarCampaign.builder().id("c-1").build())
                .clashCheck(ClashCheckResponse.builder().results(List.of()).build()).build());

        ConnectorResult r = service.run("dhis2", request(ConnectorRequest.Program.builder().id("P1").build()), false, PARTNER);

        ArgumentCaptor<CampaignDetails> sent = ArgumentCaptor.forClass(CampaignDetails.class);
        verify(campaignService).addToCalendar(isNull(), sent.capture(), eq(PARTNER));
        assertThat(sent.getValue().getAreas()).isNull();
        assertThat(sent.getValue().getBoundaries()).singleElement()
                .satisfies(b -> assertThat(b.getCode()).isEqualTo("BO"))
                .satisfies(b -> assertThat(b.getType()).isEqualTo("District"));
        assertThat(byId(r, "P1").getNotes()).anyMatch(n -> n.contains("Sierra Leone has no area list"));
    }

    @Test
    void noEventsAskForDatesAWrongTypeAndAnUnknownProgramFail() {
        when(dhis2.eventDays(any(), anyString(), eq("P5"), any(), any())).thenReturn(Optional.empty());
        when(dhis2.programs(any(), anyString(), any())).thenReturn(List.of(
                program("P5", "SMC round 9", "/SL/BO/CH1/F1"),
                program("P6", "SMC round 2", "/SL/BO/CH1/F1")));

        ConnectorResult r = service.run("dhis2", request(ConnectorRequest.Program.builder().id("P5").build(),
                ConnectorRequest.Program.builder().id("P6").campaignType("Typhoid").build(),
                ConnectorRequest.Program.builder().id("P7").build()), true, PARTNER);

        assertThat(byId(r, "P5").getAction()).isEqualTo(Action.NEEDS_DATES);
        assertThat(byId(r, "P5").getErrors().get(0).getCode()).isEqualTo(ErrorCodes.NO_EVENTS);
        assertThat(byId(r, "P6").getAction()).isEqualTo(Action.FAILED);
        assertThat(byId(r, "P6").getErrors().get(0).getCode()).isEqualTo(ErrorCodes.INVALID_CAMPAIGN_TYPE);
        assertThat(byId(r, "P7").getAction()).isEqualTo(Action.FAILED);
        assertThat(r.getFailed()).isEqualTo(2);
    }

    @Test
    void aProgramAddedBeforeIsAlreadyInTheCalendar() {
        when(dhis2.programs(any(), anyString(), any())).thenReturn(List.of(program("P1", "SMC round 1", "/SL/BO/CH1/F1")));
        UUID saved = UUID.randomUUID();
        when(campaigns.findIdBySource(eq("DHIS2"), anyString())).thenReturn(Optional.of(saved));
        when(campaigns.findById(saved)).thenReturn(StoredCampaign.builder().id(saved).name("SMC round 1").build());

        ConnectorResult r = service.run("dhis2", request(ConnectorRequest.Program.builder().id("P1").build()), false, PARTNER);

        assertThat(byId(r, "P1").getAction()).isEqualTo(Action.ALREADY_IN_CALENDAR);
        assertThat(r.getAlreadyInCalendar()).isEqualTo(1);
        verify(campaignService, never()).addToCalendar(any(), any(), any());
    }

    @Test
    void theSameProgramGetsTheSameIdForThisPartnerAndDatesOnly() {
        when(dhis2.programs(any(), anyString(), any())).thenReturn(List.of(program("P1", "SMC round 1", "/SL/BO/CH1/F1")));
        String a = byId(service.run("dhis2", request(), true, PARTNER), "P1").getExternalId();
        String again = byId(service.run("dhis2", request(), true, PARTNER), "P1").getExternalId();
        User other = new User(UUID.randomUUID(), "s2", "q@example.org", "Q", "Org2", 1L, 1L);
        String otherPartner = byId(service.run("dhis2", request(), true, other), "P1").getExternalId();
        ConnectorRequest window = request();
        window.setFromDate(0L);
        String otherWindow = byId(service.run("dhis2", window, true, PARTNER), "P1").getExternalId();

        assertThat(again).isEqualTo(a);
        assertThat(otherPartner).isNotEqualTo(a);
        assertThat(otherWindow).isNotEqualTo(a);
    }

    @Test
    void commCareAndRevealAreNotSupportedYetAndNothingIsSent() {
        refused("commcare", ErrorCodes.PLATFORM_NOT_SUPPORTED, "COMMCARE is not supported yet");
        refused("reveal", ErrorCodes.PLATFORM_NOT_SUPPORTED, "REVEAL is not supported yet");
        refused("odk", ErrorCodes.PLATFORM_NOT_SUPPORTED, "Unknown platform");
        verifyNoInteractions(dhis2);
    }

    @Test
    void theRequestIsCheckedBeforeDhis2IsCalled() {
        assertThatThrownBy(() -> service.run("dhis2", ConnectorRequest.builder().connection(ConnectorRequest.Connection
                .builder().url(URL).username("admin").build()).build(), true, PARTNER))
                .isInstanceOfSatisfying(CustomException.class, e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_CONNECTION));
        assertThatThrownBy(() -> service.run("dhis2", request(), false, PARTNER))
                .isInstanceOfSatisfying(CustomException.class, e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_PROGRAMS));
        assertThatThrownBy(() -> service.run("dhis2", request(ConnectorRequest.Program.builder().id("x];DROP").build()), true, PARTNER))
                .isInstanceOfSatisfying(CustomException.class, e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_PROGRAMS));
        assertThatThrownBy(() -> service.run("dhis2", request(ConnectorRequest.Program.builder().id("P1").build(),
                ConnectorRequest.Program.builder().id("P1").build()), true, PARTNER))
                .isInstanceOfSatisfying(CustomException.class, e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_PROGRAMS));
        assertThatThrownBy(() -> service.run("dhis2", request(ConnectorRequest.Program.builder().id("P1").startDate(5L).build()), true, PARTNER))
                .isInstanceOfSatisfying(CustomException.class, e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_DATES));
        verifyNoInteractions(dhis2);
    }

    @Test
    void aProgramTheUserMayNotReadIsSkippedAndTheOthersStillCome() {
        when(dhis2.programs(any(), anyString(), isNull())).thenReturn(List.of(
                program("P1", "SMC round 1", "/SL/BO/CH1/F1"), program("P9", "VBD v2", "/SL/BO/CH1/F1")));
        when(dhis2.eventDays(any(), anyString(), eq("P9"), any(), any()))
                .thenThrow(new CustomException(ErrorCodes.CONNECTOR_NO_ACCESS, "This DHIS2 user may not read it (HTTP 403)"));

        ConnectorResult r = service.run("dhis2", request(), true, PARTNER);

        assertThat(byId(r, "P1").getAction()).isEqualTo(Action.WOULD_ADD);
        assertThat(byId(r, "P9").getAction()).isEqualTo(Action.FAILED);
        assertThat(byId(r, "P9").getErrors().get(0).getCode()).isEqualTo(ErrorCodes.CONNECTOR_NO_ACCESS);
        assertThat(r.getFailed()).isEqualTo(1);
    }

    @Test
    void turnedOffAnswers404() {
        properties.getConnectors().setEnabled(false);
        refused("dhis2", ErrorCodes.CONNECTOR_DISABLED, "turned off");
    }

    @Test
    void thePasswordIsNeverInTheRequestsText() {
        assertThat(request().getConnection().toString()).doesNotContain("district");
        ConnectorRequest.Connection t = ConnectorRequest.Connection.builder().url(URL).token("d2pat_secret").build();
        assertThat(t.toString()).doesNotContain("d2pat_secret");
    }

    private void refused(String platform, String code, String messagePart) {
        assertThatThrownBy(() -> service.run(platform, request(), true, PARTNER))
                .isInstanceOfSatisfying(CustomException.class, e -> assertThat(e.getErrors().get(code)).contains(messagePart));
    }

    private static Candidate byId(ConnectorResult r, String id) {
        return r.getResults().stream().filter(c -> id.equals(c.getProgramId())).findFirst().orElseThrow();
    }
}
