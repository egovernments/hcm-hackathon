package org.egov.calendar.service.notify;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.ClashStatus;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.ClashRepository;
import org.egov.calendar.repository.ClashRepository.ClashRecord;
import org.egov.calendar.repository.EmailRepository;
import org.egov.calendar.repository.SubscriptionRepository;
import org.egov.calendar.repository.SubscriptionRepository.Subscription;
import org.egov.calendar.service.CalendarFileService;
import org.egov.calendar.service.CampaignTypeService;
import org.egov.calendar.web.models.ClashType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** Who is told what: owners once per flag, area sign-ups for their places, and nobody twice. */
class NotificationServiceTest {

    private static final long DAY = 86_400_000L;
    private static final String JOS_NORTH = "nigeria/plateau/jos north";

    private final EmailRepository emailRepository = mock(EmailRepository.class);
    private final EmailOutbox outbox = mock(EmailOutbox.class);
    private final ClashRepository clashRepository = mock(ClashRepository.class);
    private final CampaignRepository campaignRepository = mock(CampaignRepository.class);
    private final SubscriptionRepository subscriptionRepository = mock(SubscriptionRepository.class);
    private final CalendarFileService calendarFiles = mock(CalendarFileService.class);
    private final CampaignTypeService campaignTypes = mock(CampaignTypeService.class);
    private final CalendarProperties properties = new CalendarProperties();
    private NotificationService service;

    @BeforeEach
    void setUp() {
        properties.getMail().setTokenSecret("unit-test-secret");
        service = new NotificationService(emailRepository, outbox, new EmailTokens(properties), clashRepository,
                campaignRepository, subscriptionRepository, calendarFiles, properties, campaignTypes);
        when(outbox.link(anyString())).thenAnswer(a -> "http://localhost/campaign-calendar" + a.getArgument(0));
        when(calendarFiles.fileFor(anyString(), any())).thenReturn(new CalendarFileService.CalendarFile("c.ics", "BEGIN:VCALENDAR"));
        when(emailRepository.markNoticed(any(), anyString(), anyString(), anyLong())).thenReturn(true);
        when(campaignTypes.nameOf(any())).thenReturn("Seasonal malaria chemoprevention");
        when(subscriptionRepository.findVerifiedForPlaces(any())).thenReturn(List.of());
    }

    private static StoredCampaign campaign(String name, String ownerEmail) {
        long start = System.currentTimeMillis() + 10 * DAY;
        return StoredCampaign.builder().id(UUID.randomUUID()).name(name).sourceSystem("HCM").campaignType("SMC")
                .ownerEmail(ownerEmail).countryKey("nigeria").startDate(start).endDate(start + 5 * DAY).build();
    }

    private static ClashRecord flag(StoredCampaign a, StoredCampaign b, int score, String strength) {
        return new ClashRecord(UUID.randomUUID(), "nigeria", a.getId(), b.getId(), ClashType.OVERLAP, ClashStatus.OPEN,
                List.of(JOS_NORTH), 1, null, null, 3, null, "Same days in Jos North", "OVERLAP_SHARED_DAYS", Map.of(),
                score, strength, null, null, null, 1L, 1L, null, null, null);
    }

    private void known(ClashRecord f, StoredCampaign... campaigns) {
        when(clashRepository.findByIds(List.of(f.id()))).thenReturn(List.of(f));
        when(campaignRepository.findByIds(any())).thenReturn(List.of(campaigns));
    }

    @Test
    void placesIncludeEveryPlaceAboveThem() {
        assertThat(NotificationService.withAncestors(JOS_NORTH))
                .containsExactly(JOS_NORTH, "nigeria/plateau", "nigeria");
        assertThat(NotificationService.withAncestors("NG_PL_JN")).containsExactly("NG_PL_JN");
        assertThat(NotificationService.withAncestors(null)).isEmpty();
    }

    @Test
    void nothingStartedMeansNoLookupsButClearedFlagsAreForgotten() {
        UUID cleared = UUID.randomUUID();

        service.onFlags(List.of(), List.of(), List.of(cleared));

        verify(emailRepository).forget(List.of(cleared));
        verifyNoInteractions(clashRepository, outbox);
    }

    @Test
    void eachOwnerOfANewFlagGetsOneEmail() {
        StoredCampaign a = campaign("SMC Jos North", "owner-a@example.org");
        StoredCampaign b = campaign("Polio Jos North", "Owner-B@Example.org ");
        ClashRecord f = flag(a, b, 72, "GOOD");
        known(f, a, b);

        service.onFlags(List.of(f.id()), List.of(), List.of());

        verify(outbox).write(eq(NotificationService.KIND_FLAG), eq("owner-a@example.org"), any(), eq("c.ics"), any(),
                any(), any());
        verify(outbox).write(eq(NotificationService.KIND_FLAG), eq("owner-b@example.org"), any(), eq("c.ics"), any(),
                any(), any());
    }

    @Test
    void anOwnerOfBothSidesGetsOneEmailWithOneLine() {
        StoredCampaign a = campaign("SMC round 1", "same@example.org");
        StoredCampaign b = campaign("SMC round 1 copy", "same@example.org");
        ClashRecord f = flag(a, b, 90, "STRONG");
        known(f, a, b);

        service.onFlags(List.of(f.id()), List.of(), List.of());

        verify(outbox, times(1)).write(any(), eq("same@example.org"), any(), any(), any(), any(), any());
    }

    @Test
    void aStrongFlagAlsoCountsAsToldItIsStrong() {
        StoredCampaign a = campaign("A", "owner-a@example.org");
        StoredCampaign b = campaign("B", null);
        ClashRecord f = flag(a, b, 88, "STRONG");
        known(f, a, b);

        service.onFlags(List.of(f.id()), List.of(), List.of());

        String hash = EmailTokens.recipientHash("owner-a@example.org");
        verify(emailRepository).markNoticed(eq(f.id()), eq(hash), eq(NotificationService.STARTED), anyLong());
        verify(emailRepository).markNoticed(eq(f.id()), eq(hash), eq(NotificationService.STRONG), anyLong());
    }

    @Test
    void ownersWhoStoppedEmailsOrWereAlreadyToldHearNothing() {
        StoredCampaign a = campaign("A", "stopped@example.org").toBuilder().ownerEmailOptout(true).build();
        StoredCampaign b = campaign("B", "told@example.org");
        ClashRecord f = flag(a, b, 70, "GOOD");
        known(f, a, b);
        when(emailRepository.markNoticed(eq(f.id()), eq(EmailTokens.recipientHash("told@example.org")), anyString(),
                anyLong())).thenReturn(false);

        service.onFlags(List.of(f.id()), List.of(), List.of());

        verify(outbox, never()).write(any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void aFlagThatBecameStrongIsSentAsAStrongEmail() {
        StoredCampaign a = campaign("A", "owner-a@example.org");
        StoredCampaign b = campaign("B", null);
        ClashRecord f = flag(a, b, 84, "STRONG");
        known(f, a, b);

        service.onFlags(List.of(), List.of(f.id()), List.of());

        verify(outbox).write(eq(NotificationService.KIND_STRONG), eq("owner-a@example.org"), any(), any(), any(), any(),
                any());
    }

    @Test
    void peopleSignedUpForAPlaceAboveTheFlagHearAboutIt() {
        StoredCampaign a = campaign("A", null);
        StoredCampaign b = campaign("B", null);
        ClashRecord f = flag(a, b, 75, "GOOD");
        known(f, a, b);
        Subscription plateau = new Subscription(UUID.randomUUID(), "watcher@example.org", "nigeria/plateau",
                "Nigeria / Plateau", true, null, null, 1L);
        when(subscriptionRepository.findVerifiedForPlaces(any())).thenReturn(List.of(plateau));

        service.onFlags(List.of(f.id()), List.of(), List.of());

        verify(outbox).write(eq(NotificationService.KIND_AREA_FLAG), eq("watcher@example.org"), any(), any(), any(),
                any(), any());
    }

    @Test
    void aNewCampaignIsAnnouncedToSignUpsButNotToItsOwnOwner() {
        StoredCampaign c = campaign("SMC Jos North", "owner@example.org");
        Subscription owner = new Subscription(UUID.randomUUID(), "OWNER@example.org", JOS_NORTH, "Jos North", true,
                null, null, 1L);
        Subscription watcher = new Subscription(UUID.randomUUID(), "watcher@example.org", "nigeria", "Nigeria", true,
                null, null, 1L);
        when(subscriptionRepository.findVerifiedForPlaces(any())).thenReturn(List.of(owner, watcher));

        service.onCampaignListed(c, List.of(JOS_NORTH), List.of());

        verify(outbox).write(eq(NotificationService.KIND_NEW_CAMPAIGN), eq("watcher@example.org"), any(), any(), any(),
                any(), any());
        verify(outbox, never()).write(any(), eq("owner@example.org"), any(), any(), any(), any(), any());
    }

    @Test
    void aCampaignThatHasEndedIsNotAnnounced() {
        long past = System.currentTimeMillis() - 30 * DAY;
        StoredCampaign ended = campaign("Old", null).toBuilder().startDate(past).endDate(past + DAY).build();

        service.onCampaignListed(ended, List.of(JOS_NORTH), List.of());

        verifyNoInteractions(subscriptionRepository, outbox);
    }

    @Test
    void noRemindersAreDueWhenNoFlagStartsSoon() {
        when(clashRepository.findOpenStartingBetween(anyLong(), anyLong())).thenReturn(List.of());

        assertThat(service.sendReminders()).isZero();
        verifyNoInteractions(outbox);
    }
}
