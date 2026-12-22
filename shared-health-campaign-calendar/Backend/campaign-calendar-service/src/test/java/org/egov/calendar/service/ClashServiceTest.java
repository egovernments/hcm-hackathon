package org.egov.calendar.service;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.ClashSetting;
import org.egov.calendar.domain.DeliveryWindow;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.service.match.MatchEngine;
import org.egov.calendar.service.match.PlaceResolver;
import org.egov.calendar.service.match.PlaceResolver.Listed;
import org.egov.calendar.service.match.PlaceResolver.Places;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.ClashCheckResponse;
import org.egov.calendar.web.models.WarningDetail;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** How the overlap check picks its rules and places, and when it stops early with a warning. */
class ClashServiceTest {

    private static final long DAY = 86_400_000L;
    private static final String WARD = "nigeria/plateau/jos north";

    private final CampaignValidator validator = mock(CampaignValidator.class);
    private final CampaignRepository campaignRepository = mock(CampaignRepository.class);
    private final ClashRuleRepository ruleRepository = mock(ClashRuleRepository.class);
    private final AreaRepository areaRepository = mock(AreaRepository.class);
    private final PlaceResolver placeResolver = mock(PlaceResolver.class);
    private final ClashExplainer explainer = mock(ClashExplainer.class);
    private final SavedClashService savedClashService = mock(SavedClashService.class);
    private final CampaignMapper mapper = mock(CampaignMapper.class);
    private final CampaignTypeService campaignTypes = mock(CampaignTypeService.class);
    private final CalendarProperties properties = new CalendarProperties();
    private final ClashService service = new ClashService(validator, campaignRepository, ruleRepository, areaRepository,
            placeResolver, explainer, savedClashService, mapper, properties, campaignTypes);

    private static final ClashSetting DEFAULT = new ClashSetting("default", "District", 14);
    private static final CampaignTypeService.Resolved SMC = new CampaignTypeService.Resolved("SMC", "SMC", true);
    private static final Places IN_WARD = new Places(true, "nigeria", List.of(new Listed(WARD, 3)), List.of(WARD), List.of());

    private long start;
    private long end;

    @BeforeEach
    void setUp() {
        start = LocalDate.now(ZoneOffset.UTC).plusDays(20).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
        end = start + 5 * DAY - 1;
        when(mapper.campaignDays(any())).thenAnswer(a -> new DeliveryWindow(start, end));
        when(campaignTypes.nameOf(any())).thenReturn("Seasonal malaria chemoprevention");
    }

    private CampaignDetails details() {
        return CampaignDetails.builder().id("HCM-1").campaignName("SMC Jos North").projectType("SMC")
                .organisationName("NMEP").startDate(start).endDate(end).build();
    }

    private ClashService.Resolved resolved(Places places, CampaignTypeService.Resolved type) {
        return new ClashService.Resolved(DEFAULT, places, type);
    }

    private static List<String> codes(ClashCheckResponse r) {
        return r.getWarningDetails() == null ? List.of() : r.getWarningDetails().stream().map(WarningDetail::getCode).toList();
    }

    private StoredCampaign other(String name, String type) {
        return StoredCampaign.builder().id(UUID.randomUUID()).name(name).sourceSystem("DHIS2").organisationName("Partner")
                .campaignType(type).projectType(type).status("PLANNED").countryKey("nigeria")
                .startDate(start).endDate(end).sharedBoundaryCodes(List.of(WARD)).build();
    }

    @Test
    void theCountrysOwnSettingAndCheckLevelAreUsed() {
        CampaignDetails d = details();
        Places byDistrict = new Places(true, "mozambique", List.of(), List.of(), List.of());
        Places byDistrito = new Places(true, "mozambique", List.of(new Listed("mozambique/nampula/moma", 3)),
                List.of("mozambique/nampula/moma"), List.of());
        ClashSetting own = new ClashSetting("mozambique", "Distrito", 21);
        when(campaignTypes.resolve("SMC", true)).thenReturn(SMC);
        when(ruleRepository.findSetting(null)).thenReturn(DEFAULT);
        when(placeResolver.resolve(d, "District")).thenReturn(byDistrict);
        when(ruleRepository.findSetting("mozambique")).thenReturn(own);
        when(placeResolver.resolve(d, "Distrito")).thenReturn(byDistrito);

        ClashService.Resolved r = service.resolve(d);

        assertThat(r.setting()).isEqualTo(own);
        assertThat(r.places()).isEqualTo(byDistrito);
        assertThat(r.type()).isEqualTo(SMC);
    }

    @Test
    void placesAreNotWorkedOutTwiceWhenTheLevelIsTheSame() {
        CampaignDetails d = details();
        when(campaignTypes.resolve(any(), eq(true))).thenReturn(SMC);
        when(ruleRepository.findSetting(null)).thenReturn(DEFAULT);
        when(placeResolver.resolve(d, "District")).thenReturn(IN_WARD);
        when(ruleRepository.findSetting("nigeria")).thenReturn(new ClashSetting("nigeria", "district", 7));

        service.resolve(d);

        verify(placeResolver, times(1)).resolve(any(), anyString());
    }

    @Test
    void aCountryOnlyCampaignIsNotComparedButKeepsItsNote() {
        Places countryOnly = new Places(true, "nigeria", List.of(new Listed("nigeria", 1)), List.of("country:nigeria"),
                List.of("Add areas to get overlap checks."));

        ClashService.CheckRun run = service.run(null, details(), resolved(countryOnly, SMC), null, false, 10);

        assertThat(run.response().getResults()).isEmpty();
        assertThat(codes(run.response())).containsExactly(ClashService.WARN_AREA_NOTE);
        verify(campaignRepository, never()).findCandidates(any());
    }

    @Test
    void anUnlistedHcmTypeIsWarnedAbout() {
        Places none = new Places(false, null, List.of(), List.of(), List.of());

        ClashService.CheckRun run = service.run(null, details(),
                resolved(none, new CampaignTypeService.Resolved("MASS_TESTING", "MASS_TESTING", false)), null, false, 10);

        assertThat(codes(run.response()))
                .containsExactly(ClashService.WARN_TYPE_NOT_IN_LIST, ClashService.WARN_NO_BOUNDARY_AT_CHECK_LEVEL);
    }

    @Test
    void aCampaignThatHasEndedIsNotCompared() {
        start = LocalDate.now(ZoneOffset.UTC).minusDays(30).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli();
        end = start + 5 * DAY - 1;

        ClashService.CheckRun run = service.run(null, details(), resolved(IN_WARD, SMC), null, false, 10);

        assertThat(codes(run.response())).containsExactly(ClashService.WARN_CAMPAIGN_COMPLETED);
        verify(campaignRepository, never()).findCandidates(any());
    }

    @Test
    void candidatesAreLookedUpWithinTheWindowAndTheSameCampaignIsLeftOut() {
        when(campaignRepository.findCandidates(any())).thenReturn(List.of());

        service.run(null, details(), resolved(IN_WARD, SMC), null, false, 10);

        ArgumentCaptor<CampaignRepository.CandidateQuery> q = ArgumentCaptor.forClass(CampaignRepository.CandidateQuery.class);
        verify(campaignRepository).findCandidates(q.capture());
        assertThat(q.getValue().indexKeys()).containsExactly(WARD);
        assertThat(q.getValue().rangeStart()).isEqualTo(start - 15 * DAY);
        assertThat(q.getValue().rangeEnd()).isEqualTo(end + 15 * DAY);
        assertThat(q.getValue().excludeExternalId()).isEqualTo("HCM-1");
        assertThat(q.getValue().limit()).isEqualTo(properties.getClash().getMaxCandidates() + 1);
    }

    @Test
    void sameTypeSameAreaSameDaysIsAStrongFlag() {
        StoredCampaign twin = other("Partner SMC in Jos North", "SMC");
        when(campaignRepository.findCandidates(any())).thenReturn(List.of(twin));
        when(placeResolver.between(any(), any(), anyString(), anyMap()))
                .thenReturn(new MatchEngine.Place(1, 1, 1, 1, "District", false));

        ClashService.CheckRun run = service.run(null, details(), resolved(IN_WARD, SMC), null, false, 10);

        assertThat(run.complete()).isTrue();
        assertThat(run.response().getResults()).hasSize(1);
        assertThat(run.response().getResults().get(0).getMatchScore()).isEqualTo(100);
        assertThat(run.response().getResults().get(0).getStrength()).isEqualTo("STRONG");
        assertThat(codes(run.response())).contains(ClashService.WARN_POSSIBLE_DUPLICATE);
    }

    @Test
    void campaignsInNoSharedAreaAreNotFlagged() {
        when(campaignRepository.findCandidates(any())).thenReturn(List.of(other("Bednets elsewhere", "BEDNET")));
        when(placeResolver.between(any(), any(), anyString(), anyMap()))
                .thenReturn(new MatchEngine.Place(0, 2, 1, 1, "District", false));

        ClashService.CheckRun run = service.run(null, details(), resolved(IN_WARD, SMC), null, false, 10);

        assertThat(run.response().getResults()).isEmpty();
    }

    @Test
    void tooManyCandidatesAreCutAndSaidSo() {
        properties.getClash().setMaxCandidates(1);
        when(campaignRepository.findCandidates(any())).thenReturn(List.of(other("A", "IRS"), other("B", "IRS")));
        when(placeResolver.between(any(), any(), anyString(), anyMap()))
                .thenReturn(new MatchEngine.Place(0, 2, 1, 1, "District", false));

        ClashService.CheckRun run = service.run(null, details(), resolved(IN_WARD, SMC), null, false, 10);

        assertThat(run.complete()).isFalse();
        assertThat(codes(run.response())).contains(ClashService.WARN_TOO_MANY_CAMPAIGNS_COMPARED);
        verify(placeResolver, times(1)).between(any(), any(), anyString(), anyMap());
    }

    @Test
    void anEditOfASavedCampaignShowsWhichResultsAreSaved() {
        UUID saved = UUID.randomUUID();
        CampaignDetails d = details();
        when(campaignRepository.findIdBySource("HCM", "HCM-1")).thenReturn(Optional.of(saved));
        when(campaignTypes.resolve(any(), eq(true))).thenReturn(SMC);
        when(ruleRepository.findSetting(null)).thenReturn(DEFAULT);
        when(ruleRepository.findSetting("nigeria")).thenReturn(DEFAULT);
        when(placeResolver.resolve(d, "District")).thenReturn(IN_WARD);
        when(campaignRepository.findCandidates(any())).thenReturn(List.of());

        service.check(null, d, false);

        verify(validator).validateForCheck(d);
        verify(savedClashService).markSaved(eq(saved), any());
    }

    @Test
    void warningsAreKeptAsTextAndAsCodes() {
        ClashCheckResponse r = ClashCheckResponse.builder().build();

        ClashService.addWarning(r, ClashService.warning("X", Map.of("n", 1), "Note one"));
        ClashService.addWarning(r, ClashService.warning("Y", Map.of(), "Note two"));

        assertThat(r.getWarnings()).containsExactly("Note one", "Note two");
        assertThat(r.getWarningDetails()).extracting(WarningDetail::getCode).containsExactly("X", "Y");
    }
}
