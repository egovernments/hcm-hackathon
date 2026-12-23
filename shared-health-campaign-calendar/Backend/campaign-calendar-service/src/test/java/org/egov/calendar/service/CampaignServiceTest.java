package org.egov.calendar.service;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.ClashSetting;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.audit.AuditLog;
import org.egov.calendar.service.match.PlaceResolver;
import org.egov.calendar.service.notify.NotificationService;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.CalendarCampaign;
import org.egov.calendar.web.models.CampaignCalendarResponse;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.CampaignSearchCriteria;
import org.egov.calendar.web.models.ClashCheckResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** The save rules of CampaignService: who it is saved for, which status gets checked, and duplicates. */
class CampaignServiceTest {

    private static final UUID SAVED = UUID.randomUUID();
    private static final PlaceResolver.Places PLACES = new PlaceResolver.Places(true, "nigeria",
            List.of(new PlaceResolver.Listed("nigeria/plateau/jos north", 3)),
            List.of("nigeria/plateau/jos north"), List.of());

    private final CampaignValidator validator = mock(CampaignValidator.class);
    private final CampaignMapper mapper = mock(CampaignMapper.class);
    private final CampaignRepository repository = mock(CampaignRepository.class);
    private final ClashService clashService = mock(ClashService.class);
    private final SavedClashService savedClashService = mock(SavedClashService.class);
    private final TelemetryService telemetry = mock(TelemetryService.class);
    private final CampaignLookup campaignLookup = mock(CampaignLookup.class);
    private final NotificationService notifications = mock(NotificationService.class);
    private final AuditLog auditLog = mock(AuditLog.class);
    private final CampaignService service = new CampaignService(validator, mapper, repository, clashService,
            savedClashService, telemetry, campaignLookup, new CalendarProperties(), notifications, auditLog);

    private final ClashService.Resolved resolved = new ClashService.Resolved(new ClashSetting("default", "District", 14),
            PLACES, new CampaignTypeService.Resolved("SMC", "Seasonal malaria chemoprevention", true));

    private String status = "PLANNED";

    @BeforeEach
    void setUp() {
        when(clashService.resolve(any())).thenReturn(resolved);
        when(mapper.toStored(any(), anyString(), anyString(), anyLong())).thenAnswer(a -> stored(status, a.getArgument(1)));
        when(repository.findIdBySource(anyString(), anyString())).thenReturn(Optional.empty());
        when(repository.upsert(any(), any(), any(), anyBoolean())).thenReturn(SAVED);
        when(repository.findById(SAVED)).thenAnswer(a -> stored(status, "HCM-1").toBuilder().id(SAVED).build());
        when(mapper.toApiNow(any())).thenReturn(new CalendarCampaign());
        when(clashService.run(any(), any(), any(), any(), anyBoolean(), anyInt()))
                .thenReturn(new ClashService.CheckRun(ClashCheckResponse.builder().results(new ArrayList<>()).build(), true));
        when(clashService.notChecked(any(), any(), anyString()))
                .thenReturn(ClashCheckResponse.builder().results(new ArrayList<>()).build());
        when(savedClashService.recordForCampaign(any(), any(), any(), any(), anyBoolean())).thenReturn(List.of());
    }

    private static StoredCampaign stored(String status, String externalId) {
        return StoredCampaign.builder().id(UUID.randomUUID()).sourceSystem("HCM").externalId(externalId)
                .name("SMC Jos North").projectType("SMC").campaignType("SMC").status(status)
                .startDate(1L).endDate(2L).build();
    }

    private static CampaignDetails details() {
        return CampaignDetails.builder().id(" HCM-1 ").campaignName("SMC Jos North").projectType("SMC")
                .startDate(1L).endDate(2L).build();
    }

    @Test
    void aPlannedCampaignIsSavedCheckedAndAnnounced() {
        CampaignCalendarResponse res = service.addToCalendar(null, details());

        assertThat(res.getAction()).isEqualTo(CampaignService.CREATED);
        verify(repository).lockForSave();
        verify(repository).savePlaces(eq(SAVED), eq("nigeria"), eq(PLACES.listed()), eq(PLACES.indexKeys()));
        verify(clashService).run(any(), any(), eq(resolved), eq(SAVED), eq(false), eq(Integer.MAX_VALUE));
        verify(notifications).onCampaignListed(any(), eq(List.of("nigeria/plateau/jos north")), any());
        verify(telemetry).record(any(), eq(TelemetryService.CAMPAIGN_ADDED), eq(SAVED), any(), eq("HCM"), any());
        verify(auditLog).campaignSaved(eq(SAVED), eq(null), any(), any(), eq("HCM"), eq("nigeria"), eq(null));
    }

    @Test
    void theIdIsTrimmedBeforeItIsSaved() {
        CampaignDetails d = details();
        service.addToCalendar(null, d);

        assertThat(d.getId()).isEqualTo("HCM-1");
        verify(repository).findIdBySource("HCM", "HCM-1");
    }

    @Test
    void addingTheSameCampaignTwiceIsAConflictAndWritesNothing() {
        UUID existing = UUID.randomUUID();
        when(repository.findIdBySource("HCM", "HCM-1")).thenReturn(Optional.of(existing));
        when(repository.findById(existing)).thenReturn(stored("PLANNED", "HCM-1"));

        assertThatThrownBy(() -> service.addToCalendar(null, details()))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.CAMPAIGN_ALREADY_IN_CALENDAR);
                    assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT);
                });
        verify(repository, never()).upsert(any(), any(), any(), anyBoolean());
    }

    @Test
    void syncUpdatesAnExistingCampaignAndDoesNotAnnounceItAgain() {
        UUID existing = UUID.randomUUID();
        when(repository.findIdBySource("HCM", "HCM-1")).thenReturn(Optional.of(existing));
        when(repository.findById(existing)).thenReturn(stored("PLANNED", "HCM-1"));

        CampaignCalendarResponse res = service.syncToCalendar(null, details());

        assertThat(res.getAction()).isEqualTo(CampaignService.UPDATED);
        assertThat(res.getPreviousStatus()).isEqualTo("PLANNED");
        verify(notifications, never()).onCampaignListed(any(), any(), any());
        verify(telemetry).record(any(), eq(TelemetryService.CAMPAIGN_UPDATED), eq(SAVED), any(), any(), any());
    }

    @Test
    void aDraftIsCheckedAsAPreviewAndItsFlagsAreNotKept() {
        status = "DRAFT";

        CampaignCalendarResponse res = service.addToCalendar(null, details());

        verify(savedClashService).recordForCampaign(eq(SAVED), any(), any(), eq(List.of()), eq(true));
        assertThat(res.getClashCheck().getWarningDetails())
                .anySatisfy(w -> assertThat(w.getCode()).isEqualTo(ClashService.WARN_DRAFT_PREVIEW_ONLY));
        verify(notifications, never()).onCampaignListed(any(), any(), any());
    }

    @Test
    void aCancelledCampaignIsNotChecked() {
        status = "CANCELLED";

        service.syncToCalendar(null, details());

        verify(clashService, never()).run(any(), any(), any(), any(), anyBoolean(), anyInt());
        verify(clashService).notChecked(any(), any(), eq("CANCELLED"));
        verify(savedClashService).recordForCampaign(eq(SAVED), any(), any(), eq(List.of()), eq(true));
    }

    @Test
    void aSignedInPartnerIsTheOwnerAndTheCampaignIsManual() {
        User partner = new User(UUID.randomUUID(), "sub", "partner@example.org", "Partner", "Malaria Consortium", 1L, 1L);
        CampaignDetails d = details();

        service.addToCalendar(null, d, partner);

        assertThat(d.getOwnerEmail()).isEqualTo("partner@example.org");
        assertThat(d.getOrganisationName()).isEqualTo("Malaria Consortium");
        assertThat(d.getSourceSystem()).isEqualTo("MANUAL");
        verify(validator).validateForUpsert(d, true);
        ArgumentCaptor<StoredCampaign> saved = ArgumentCaptor.forClass(StoredCampaign.class);
        verify(repository).upsert(saved.capture(), any(), any(), eq(true));
        assertThat(saved.getValue().getCreatedBy()).isEqualTo(partner.id());
    }

    @Test
    void aPartnerWithoutAnIdGetsOneMade() {
        CampaignDetails d = details();
        d.setId(null);
        d.setSourceSystem("DHIS2");

        service.addToCalendar(null, d);

        assertThat(d.getId()).startsWith("CAL-");
        verify(validator).validateForUpsert(d, true);
    }

    private static final User PARTNER = new User(UUID.randomUUID(), "sub", "partner@example.org", "Partner", "Org A", 1L, 1L);

    /** A saved partner campaign with the same type and days as the one being added. */
    private void saved(StoredCampaign c, String... areas) {
        org.mockito.Mockito.doAnswer(a -> stored(status, a.getArgument(1)).toBuilder().sourceSystem("MANUAL")
                        .organisationName(((CampaignDetails) a.getArgument(0)).getOrganisationName()).build())
                .when(mapper).toStored(any(), anyString(), anyString(), anyLong());
        when(repository.findByTypeAndDays(eq("SMC"), anyLong(), anyLong(), anyLong(), anyLong())).thenReturn(List.of(c));
        when(repository.findListedAreas(List.of(c.getId()))).thenReturn(java.util.Map.of(c.getId(),
                java.util.Arrays.stream(areas).map(k -> new PlaceResolver.Listed(k, 3)).toList()));
    }

    private static StoredCampaign partnerCampaign(String organisation) {
        return stored("PLANNED", "CSV-1").toBuilder().sourceSystem("CSV").name("smc - jos north").organisationName(organisation).build();
    }

    private static CampaignDetails withoutId() {
        CampaignDetails d = details();
        d.setId(null);
        return d;
    }

    @Test
    void theSameDetailsUnderAnotherIdAreAConflictAndWriteNothing() {
        saved(partnerCampaign("Org A"), "nigeria/plateau/jos north");

        assertThatThrownBy(() -> service.addToCalendar(null, withoutId(), PARTNER))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.CAMPAIGN_ALREADY_IN_CALENDAR);
                    assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT);
                });
        assertThat(service.isInCalendar(service.prepare(details(), PARTNER))).isTrue();
        verify(repository, never()).upsert(any(), any(), any(), anyBoolean());
    }

    @Test
    void anotherOrganisationOrOtherAreasAreNotTheSameCampaign() {
        saved(partnerCampaign("Org B"), "nigeria/plateau/jos north");
        assertThat(service.addToCalendar(null, withoutId(), PARTNER).getAction()).isEqualTo(CampaignService.CREATED);

        saved(partnerCampaign("Org A"), "nigeria/plateau/bassa");
        assertThat(service.addToCalendar(null, withoutId(), PARTNER).getAction()).isEqualTo(CampaignService.CREATED);
    }

    @Test
    void hcmCampaignsAreKnownByTheirIdOnly() {
        service.addToCalendar(null, details());
        verify(repository, never()).findByTypeAndDays(anyString(), anyLong(), anyLong(), anyLong(), anyLong());
    }

    @Test
    void aPartnerCannotChangeSomeoneElsesCampaign() {
        UUID existing = UUID.randomUUID();
        when(repository.findIdBySource("MANUAL", "HCM-1")).thenReturn(Optional.of(existing));
        when(repository.findById(existing)).thenReturn(partnerCampaign("Org A").toBuilder().createdBy(UUID.randomUUID()).build());

        assertThatThrownBy(() -> service.syncToCalendar(null, details(), PARTNER))
                .isInstanceOfSatisfying(CustomException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        verify(repository, never()).upsert(any(), any(), any(), anyBoolean());
    }

    @Test
    void myCampaignsNeedASignIn() {
        CampaignSearchCriteria mine = CampaignSearchCriteria.builder().mine(true).build();

        assertThatThrownBy(() -> service.search(null, mine, null))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.SIGN_IN_REQUIRED);
                    assertThat(e.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED);
                });
    }

    @Test
    void searchMarksTheCampaignsTheSignedInPartnerAdded() {
        User partner = new User(UUID.randomUUID(), "sub", "partner@example.org", "Partner", null, 1L, 1L);
        StoredCampaign mineRow = stored("PLANNED", "A").toBuilder().createdBy(partner.id()).build();
        StoredCampaign other = stored("PLANNED", "B");
        CalendarCampaign apiMine = new CalendarCampaign();
        CalendarCampaign apiOther = new CalendarCampaign();
        when(mapper.toApiNow(mineRow)).thenReturn(apiMine);
        when(mapper.toApiNow(other)).thenReturn(apiOther);
        CampaignSearchCriteria criteria = CampaignSearchCriteria.builder().mine(true).build();
        when(repository.search(criteria, 50, 0)).thenReturn(List.of(mineRow, other));

        service.search(null, criteria, partner);

        assertThat(criteria.getAddedBy()).isEqualTo(partner.id());
        assertThat(apiMine.getAddedByMe()).isTrue();
        assertThat(apiOther.getAddedByMe()).isFalse();
    }

    @Test
    void anUnknownCampaignIs404() {
        when(campaignLookup.find("nope", null)).thenReturn(null);

        assertThatThrownBy(() -> service.detail(" nope ", null))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
    }
}
