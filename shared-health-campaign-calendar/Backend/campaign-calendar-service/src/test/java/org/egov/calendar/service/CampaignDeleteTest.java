package org.egov.calendar.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AuditRepository;
import org.egov.calendar.repository.AuditRepository.AuditRow;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.ClashRepository;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.audit.Actor;
import org.egov.calendar.service.audit.AuditLog;
import org.egov.calendar.service.audit.CampaignDiff;
import org.egov.calendar.service.notify.NotificationService;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.CampaignDeleteResponse;
import org.egov.calendar.web.models.CampaignDetails;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.http.HttpStatus;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** Deleting a campaign (only its creator) and the reason given for a change or a delete. */
class CampaignDeleteTest {

    private static final UUID ID = UUID.randomUUID();
    private static final User CREATOR = new User(UUID.randomUUID(), "sub-a", "a@example.org", "Partner A", "Org A", 1L, 1L);
    private static final User OTHER = new User(UUID.randomUUID(), "sub-b", "b@example.org", "Partner B", "Org B", 1L, 1L);

    private final CampaignRepository repository = mock(CampaignRepository.class);
    private final CampaignLookup lookup = mock(CampaignLookup.class);
    private final TelemetryService telemetry = mock(TelemetryService.class);
    private final AuditLog auditLog = mock(AuditLog.class);
    private final CampaignService service = new CampaignService(mock(CampaignValidator.class), mock(CampaignMapper.class),
            repository, mock(ClashService.class), mock(SavedClashService.class), telemetry, lookup, new CalendarProperties(),
            mock(NotificationService.class), auditLog);

    private static StoredCampaign campaign(UUID createdBy, String source) {
        return StoredCampaign.builder().id(ID).name("Measles outbreak response").sourceSystem(source).externalId("CAL-1")
                .status("PLANNED").countryKey("chad").createdBy(createdBy).startDate(1L).endDate(2L).build();
    }

    @Test
    void theCreatorDeletesItWithItsFlagsAndTheReasonIsKept() {
        when(lookup.find("CAL-1", "MANUAL")).thenReturn(campaign(CREATOR.id(), "MANUAL"));
        when(repository.countFlags(ID)).thenReturn(3);
        when(repository.delete(ID)).thenReturn(true);

        CampaignDeleteResponse res = service.delete(null, " CAL-1 ", "MANUAL", CREATOR, " Our plans changed ");

        assertThat(res.getCampaignId()).isEqualTo(ID.toString());
        assertThat(res.getExternalId()).isEqualTo("CAL-1");
        assertThat(res.getRemovedFlags()).isEqualTo(3);
        InOrder order = inOrder(repository, lookup);
        order.verify(repository).lockForSave();
        order.verify(lookup).find("CAL-1", "MANUAL");
        order.verify(repository).delete(ID);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, Object>> changes = ArgumentCaptor.forClass(Map.class);
        verify(auditLog).record(eq(AuditLog.CAMPAIGN), eq(ID.toString()), eq(AuditLog.DELETED), changes.capture(), any(),
                eq("MANUAL"), eq("chad"));
        assertThat(changes.getValue()).containsEntry("reason", "Our plans changed").containsEntry("removedFlags", 3)
                .containsKeys("name", "status");
        verify(telemetry).record(any(), eq(TelemetryService.CAMPAIGN_DELETED), eq(ID), any(), eq("MANUAL"), any());
    }

    @Test
    void withoutSignInItIs401AndNothingIsLookedUp() {
        assertThatThrownBy(() -> service.delete(null, "CAL-1", "MANUAL", null, null))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.SIGN_IN_REQUIRED);
                    assertThat(e.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED);
                });
        verifyNoInteractions(lookup);
        verify(repository, never()).delete(any());
    }

    @Test
    void anotherPartnerGets403() {
        when(lookup.find("CAL-1", null)).thenReturn(campaign(CREATOR.id(), "MANUAL"));

        assertThatThrownBy(() -> service.delete(null, "CAL-1", null, OTHER, null))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.NOT_YOUR_CAMPAIGN);
                    assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
                });
        verify(repository, never()).delete(any());
        verify(auditLog, never()).record(any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void campaignsWithoutACreatorCannotBeDeletedHere() {
        // HCM's own campaigns, and campaigns added without a sign-in
        when(lookup.find(anyString(), any())).thenReturn(campaign(null, "HCM"));

        assertThatThrownBy(() -> service.delete(null, "hcm-1", null, CREATOR, null))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getErrors()).containsKey(ErrorCodes.NOT_YOUR_CAMPAIGN));
        verify(repository, never()).delete(any());
    }

    @Test
    void anUnknownOrMissingIdIsRefused() {
        when(lookup.find("nope", null)).thenReturn(null);
        assertThatThrownBy(() -> service.delete(null, "nope", null, CREATOR, null))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.CAMPAIGN_NOT_FOUND);
                    assertThat(e.getStatus()).isEqualTo(HttpStatus.NOT_FOUND);
                });
        assertThatThrownBy(() -> service.delete(null, " ", null, CREATOR, null))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_CAMPAIGN_ID));
    }

    @Test
    void aReasonLongerThan200IsRefusedForDeleteAndEdit() {
        String tooLong = "x".repeat(CampaignService.MAX_REASON + 1);

        assertThatThrownBy(() -> service.delete(null, "CAL-1", null, CREATOR, tooLong))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_FIELD_LENGTH));
        assertThatThrownBy(() -> service.syncToCalendar(null, new CampaignDetails(), CREATOR, tooLong))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_FIELD_LENGTH));
        verify(repository, never()).delete(any());
        verify(repository, never()).lockForSave();
    }

    @SuppressWarnings("unchecked")
    @Test
    void theReasonForAnEditIsKeptWithTheChangesInTheHistory() {
        AuditRepository rows = mock(AuditRepository.class);
        AuditLog real = new AuditLog(rows, mock(CampaignRepository.class), mock(ClashRepository.class), mock(CampaignLookup.class),
                new ObjectMapper());
        StoredCampaign before = campaign(CREATOR.id(), "MANUAL");
        StoredCampaign after = before.toBuilder().endDate(5L).build();

        real.campaignSaved(ID, CampaignDiff.Snapshot.of(before, List.of(), List.of()), CampaignDiff.Snapshot.of(after, List.of(), List.of()),
                Actor.partner(CREATOR.id(), null), "MANUAL", "chad", "Delivering it together with another campaign");

        ArgumentCaptor<List<AuditRow>> saved = ArgumentCaptor.forClass(List.class);
        verify(rows).insert(saved.capture());
        assertThat(saved.getValue().get(0).changesJson()).contains("\"endDate\":{\"from\":2,\"to\":5}")
                .contains("\"reason\":\"Delivering it together with another campaign\"");
    }

    @Test
    void aReasonAloneChangesNothingSoNothingIsWritten() {
        AuditRepository rows = mock(AuditRepository.class);
        AuditLog real = new AuditLog(rows, mock(CampaignRepository.class), mock(ClashRepository.class), mock(CampaignLookup.class),
                new ObjectMapper());
        CampaignDiff.Snapshot same = CampaignDiff.Snapshot.of(campaign(CREATOR.id(), "MANUAL"), List.of(), List.of());

        real.campaignSaved(ID, same, same, Actor.partner(CREATOR.id(), null), "MANUAL", "chad", "Our plans changed");

        verify(rows, never()).insert(any());
    }
}
