package org.egov.calendar.service.notify;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.EmailRepository;
import org.egov.calendar.repository.SubscriptionRepository;
import org.egov.calendar.repository.SubscriptionRepository.Subscription;
import org.egov.calendar.service.TelemetryService;
import org.egov.calendar.service.area.AreaService;
import org.egov.calendar.service.audit.AuditLog;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class SubscriptionServiceTest {

    private static final String PLACE = "nigeria/plateau/jos north";
    private static final AreaRepository.AreaRow JOS_NORTH = new AreaRepository.AreaRow(PLACE, "Jos North", 3,
            "District", "nigeria/plateau", "nigeria", "Nigeria / Plateau / Jos North");

    private final SubscriptionRepository subscriptions = mock(SubscriptionRepository.class);
    private final EmailRepository emails = mock(EmailRepository.class);
    private final AreaRepository areas = mock(AreaRepository.class);
    private final AreaService areaService = mock(AreaService.class);
    private final CampaignRepository campaigns = mock(CampaignRepository.class);
    private final EmailOutbox outbox = mock(EmailOutbox.class);
    private final TelemetryService telemetry = mock(TelemetryService.class);
    private final AuditLog auditLog = mock(AuditLog.class);
    private final CalendarProperties properties = new CalendarProperties();
    private EmailTokens tokens;
    private SubscriptionService service;

    @BeforeEach
    void setUp() {
        properties.getMail().setTokenSecret("unit-test-secret");
        tokens = new EmailTokens(properties);
        service = new SubscriptionService(subscriptions, emails, areas, areaService, campaigns, outbox, tokens,
                telemetry, properties, auditLog);
        when(outbox.link(anyString())).thenAnswer(a -> "http://localhost/campaign-calendar" + a.getArgument(0));
        when(areaService.resolvePath(List.of("Nigeria", "Plateau", "Jos North"))).thenReturn(JOS_NORTH);
    }

    @Test
    void aBadEmailAndAMissingAreaAreBothReported() {
        assertThatThrownBy(() -> service.subscribe("not-an-email", " "))
                .isInstanceOfSatisfying(CustomException.class, e -> assertThat(e.getErrors())
                        .containsOnlyKeys(ErrorCodes.INVALID_EMAIL, ErrorCodes.INVALID_AREA_CODE));
        verifyNoInteractions(outbox);
    }

    @Test
    void aNewSignUpIsSavedUnconfirmedAndGetsAConfirmationEmail() {
        when(subscriptions.find("someone@example.org", PLACE)).thenReturn(Optional.empty());

        service.subscribe(" Someone@Example.org ", "Nigeria / Plateau / Jos North");

        verify(subscriptions).saveUnverified(eq("someone@example.org"), eq(PLACE), eq("Nigeria / Plateau / Jos North"),
                anyString(), anyLong(), anyLong());
        verify(outbox).write(eq(NotificationService.KIND_VERIFY), eq("someone@example.org"), any(), any(), any(), any(),
                any());
    }

    @Test
    void anAlreadyConfirmedSignUpSendsNothingAndSaysNothingDifferent() {
        when(subscriptions.find("someone@example.org", PLACE)).thenReturn(Optional.of(
                new Subscription(UUID.randomUUID(), "someone@example.org", PLACE, "Jos North", true, null, null, 1L)));

        service.subscribe("someone@example.org", "Nigeria/Plateau/Jos North");

        verify(subscriptions, never()).saveUnverified(any(), any(), any(), any(), anyLong(), anyLong());
        verifyNoInteractions(emails);
        verify(outbox, never()).write(any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void aRepeatAskWithinTenMinutesSendsNothing() {
        long hours = properties.getMail().getVerifyHours() * 3_600_000L;
        long askedJustNow = System.currentTimeMillis() + hours;
        when(subscriptions.find("someone@example.org", PLACE)).thenReturn(Optional.of(
                new Subscription(UUID.randomUUID(), "someone@example.org", PLACE, "Jos North", false, "h",
                        askedJustNow, 1L)));

        service.subscribe("someone@example.org", "Nigeria/Plateau/Jos North");

        verify(outbox, never()).write(any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void tooManyConfirmationEmailsTodaySendsNothing() {
        when(subscriptions.find(anyString(), anyString())).thenReturn(Optional.empty());
        when(emails.countVerifySince(eq("someone@example.org"), anyLong()))
                .thenReturn(properties.getMail().getMaxVerifyEmailsPerDay());

        service.subscribe("someone@example.org", "Nigeria/Plateau/Jos North");

        verify(outbox, never()).write(any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void anHcmCodeFindsItsAreaOrACampaignThatUsesIt() {
        when(areas.findByCodeAnyHierarchy("NG_PL_JN")).thenReturn(List.of(JOS_NORTH));
        assertThat(service.place("NG_PL_JN")).isEqualTo(new SubscriptionService.Place(PLACE, "Nigeria / Plateau / Jos North"));

        when(areas.findByCodeAnyHierarchy("MZ_MOMA")).thenReturn(List.of());
        when(campaigns.boundaryCodeExists("MZ_MOMA")).thenReturn(true);
        assertThat(service.place("MZ_MOMA")).isEqualTo(new SubscriptionService.Place("MZ_MOMA", "MZ_MOMA"));
    }

    @Test
    void anUnknownOrSharedCodeIsRefused() {
        when(areas.findByCodeAnyHierarchy("NOPE")).thenReturn(List.of());
        when(campaigns.boundaryCodeExists("NOPE")).thenReturn(false);
        assertThatThrownBy(() -> service.place("NOPE"))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.AREA_NOT_FOUND);
                    assertThat(e.getStatus()).isEqualTo(HttpStatus.NOT_FOUND);
                });

        when(areas.findByCodeAnyHierarchy("TWICE")).thenReturn(List.of(JOS_NORTH, JOS_NORTH));
        assertThatThrownBy(() -> service.place("TWICE"))
                .isInstanceOfSatisfying(CustomException.class,
                        e -> assertThat(e.getErrors()).containsKey(ErrorCodes.AREA_AMBIGUOUS));
    }

    @Test
    void confirmingMarksTheSignUpAndAuditsThePlaceNotTheAddress() {
        UUID id = UUID.randomUUID();
        Subscription pending = new Subscription(id, "someone@example.org", PLACE, "Jos North", false,
                EmailTokens.sha256("tok"), System.currentTimeMillis() + 60_000L, 1L);
        when(subscriptions.findByVerifyHash(EmailTokens.sha256("tok"))).thenReturn(Optional.of(pending));

        assertThat(service.confirm("tok")).isEqualTo(pending);

        verify(subscriptions).markVerified(eq(id), anyLong());
        verify(auditLog).record(eq(AuditLog.SUBSCRIPTION), eq(id.toString()), eq(AuditLog.CONFIRMED),
                eq(java.util.Map.of("place", java.util.Map.of("to", PLACE))), any(), any(), eq("nigeria"));
    }

    @Test
    void anExpiredOrMissingConfirmationLinkDoesNothing() {
        Subscription expired = new Subscription(UUID.randomUUID(), "someone@example.org", PLACE, "Jos North", false,
                "h", System.currentTimeMillis() - 1L, 1L);
        when(subscriptions.findByVerifyHash(EmailTokens.sha256("old"))).thenReturn(Optional.of(expired));

        assertThat(service.confirm("old")).isNull();
        assertThat(service.confirm(null)).isNull();
        assertThat(service.confirm("x".repeat(201))).isNull();
        verify(subscriptions, never()).markVerified(any(), anyLong());
    }

    @Test
    void unsubscribeNeedsALinkThisServiceSigned() {
        UUID id = UUID.randomUUID();
        Subscription s = new Subscription(id, "someone@example.org", PLACE, "Jos North", true, null, null, 1L);
        when(subscriptions.findById(id)).thenReturn(Optional.of(s));
        when(subscriptions.delete(id)).thenReturn(true);

        assertThat(service.unsubscribe(id.toString(), "forged")).isNull();
        assertThat(service.unsubscribe("not-a-uuid", "x")).isNull();
        verify(subscriptions, never()).delete(any());

        String good = tokens.sign("unsubscribe", id.toString());
        assertThat(service.validUnsubscribeLink(id.toString(), good)).isTrue();
        assertThat(service.unsubscribe(id.toString(), good)).isEqualTo(s);
        verify(subscriptions).delete(id);
        verify(telemetry).record(any(), eq(TelemetryService.UNSUBSCRIBED), any(), any(), any(), any());
    }

    @Test
    void stopOwnerEmailsWorksOnceWithAnOwnerLink() {
        UUID id = UUID.randomUUID();
        StoredCampaign c = StoredCampaign.builder().id(id).countryKey("nigeria").sourceSystem("HCM").build();
        when(campaigns.findById(id)).thenReturn(c);
        String owner = tokens.sign("owner", id.toString());

        assertThat(service.stopOwnerEmails(id.toString(), tokens.sign("unsubscribe", id.toString()))).isNull();
        assertThat(service.stopOwnerEmails(id.toString(), owner)).isEqualTo(c);
        verify(campaigns).stopOwnerEmails(id);

        StoredCampaign stopped = c.toBuilder().ownerEmailOptout(true).build();
        when(campaigns.findById(id)).thenReturn(stopped);
        service.stopOwnerEmails(id.toString(), owner);
        verify(campaigns).stopOwnerEmails(id);
    }
}
