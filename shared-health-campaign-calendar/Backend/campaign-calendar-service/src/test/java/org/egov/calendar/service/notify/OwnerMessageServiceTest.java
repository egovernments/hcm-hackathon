package org.egov.calendar.service.notify;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.EmailRepository;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.CampaignTypeService;
import org.egov.calendar.service.ClashService;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.ClashCheckResponse;
import org.egov.calendar.web.models.ClashMessageRequest.Message;
import org.egov.calendar.web.models.ClashResult;
import org.egov.calendar.web.models.MatchDetail;
import org.egov.calendar.web.models.OtherCampaign;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** A partner's message goes only to a campaign that overlaps, only with consent, and never gives an address away. */
class OwnerMessageServiceTest {

    private static final long DAY = 86_400_000L;
    private static final UUID OTHER = UUID.randomUUID();
    private static final User AMINA = new User(UUID.randomUUID(), "sub", "Amina@example.org", "Amina", "Helping Hands", 1L, 1L, "NGO", List.of());

    private final ClashService clashService = mock(ClashService.class);
    private final CampaignRepository campaigns = mock(CampaignRepository.class);
    private final EmailRepository emails = mock(EmailRepository.class);
    private final EmailOutbox outbox = mock(EmailOutbox.class);
    private final CampaignTypeService types = mock(CampaignTypeService.class);
    private final CalendarProperties properties = new CalendarProperties();
    private OwnerMessageService service;

    @BeforeEach
    void setUp() {
        properties.getMail().setTokenSecret("unit-test-secret");
        service = new OwnerMessageService(clashService, campaigns, emails, outbox, new EmailTokens(properties), types, properties);
        when(outbox.enabled()).thenReturn(true);
        when(outbox.link(anyString())).thenAnswer(a -> "http://localhost" + a.getArgument(0));
        when(types.resolve(any(), anyBoolean())).thenReturn(new CampaignTypeService.Resolved("POLIO", "Polio", true));
        when(types.nameOf(any())).thenReturn("Polio vaccination");
        when(emails.markNoticed(any(), anyString(), anyString(), anyLong())).thenReturn(true);
        overlapsWith(OTHER);
        owner("owner@example.org", false);
    }

    private void overlapsWith(UUID id) {
        when(clashService.check(any(), any(), anyBoolean())).thenReturn(ClashCheckResponse.builder().results(List.of(
                ClashResult.builder().otherCampaign(OtherCampaign.builder().id(id.toString()).build())
                        .sharedBoundaries(List.of("nigeria/kano/dala"))
                        .match(MatchDetail.builder().messages(Map.of(id.toString(),
                                List.of("Strong match (83%)", "60% of your campaign's days overlap"))).build())
                        .build())).build());
    }

    private void owner(String email, boolean stopped) {
        when(campaigns.findByIds(any())).thenReturn(List.of(StoredCampaign.builder().id(OTHER).name("Kano polio round")
                .organisationName("Other Org").ownerEmail(email).ownerEmailOptout(stopped).countryKey("nigeria")
                .startDate(10 * DAY).endDate(12 * DAY).build()));
    }

    private static CampaignDetails details() {
        return CampaignDetails.builder().campaignName("Our polio round").projectType("POLIO").organisationName("Someone Else")
                .startDate(11 * DAY).endDate(13 * DAY).build();
    }

    private static Message message(String note) {
        return new Message(OTHER.toString(), note, true, true);
    }

    private String refusal(Message m) {
        CustomException e = catchThrowableOfType(() -> service.send(AMINA, details(), m), CustomException.class);
        verify(outbox, never()).writeReplyable(any(), any(), any(), any(), any(), any());
        return String.join(",", e.getErrors().keySet());
    }

    @Test
    void theOwnerGetsTheMessageAndCanAnswerTheSender() {
        assertThat(service.send(AMINA, details(), message("Shall we share teams?\r\nCall me."))).isEqualTo("Other Org");
        ArgumentCaptor<EmailComposer.Text> text = ArgumentCaptor.forClass(EmailComposer.Text.class);
        verify(outbox).writeReplyable(eq("MESSAGE"), eq("owner@example.org"), eq("amina@example.org"), text.capture(), any(), any());
        assertThat(text.getValue().subject()).isEqualTo("Message from Helping Hands about Kano polio round");
        assertThat(text.getValue().body()).contains("Amina from Helping Hands", "> Shall we share teams?\n> Call me.",
                "Our polio round (Helping Hands)", "Polio vaccination", "Strong match (83%)", "60% of your campaign's days overlap",
                "amina@example.org", "_stopOwnerEmails").doesNotContain("Someone Else", "owner@example.org");
    }

    @Test
    void bothConsentsAreNeeded() {
        assertThat(refusal(new Message(OTHER.toString(), "", true, false))).isEqualTo(ErrorCodes.CONSENT_REQUIRED);
        assertThat(refusal(new Message(OTHER.toString(), "", false, true))).isEqualTo(ErrorCodes.CONSENT_REQUIRED);
        verify(clashService, never()).check(any(), any(), anyBoolean());
    }

    @Test
    void onlyACampaignThatOverlapsCanBeWrittenTo() {
        overlapsWith(UUID.randomUUID());
        assertThat(refusal(message(""))).isEqualTo(ErrorCodes.NOT_OVERLAPPING);
    }

    @Test
    void ownersWithoutAnEmailOrWhoStoppedEmailsAreLeftAlone() {
        owner(null, false);
        assertThat(refusal(message(""))).isEqualTo(ErrorCodes.NO_CONTACT);
        owner("owner@example.org", true);
        assertThat(refusal(message(""))).isEqualTo(ErrorCodes.NO_CONTACT);
        owner("amina@example.org", false);
        assertThat(refusal(message(""))).isEqualTo(ErrorCodes.INVALID_MESSAGE);
    }

    @Test
    void oneMessageADayPerCampaignAndAFewInAll() {
        when(emails.markNoticed(any(), anyString(), anyString(), anyLong())).thenReturn(false);
        assertThat(refusal(message(""))).isEqualTo(ErrorCodes.ALREADY_MESSAGED);
        when(emails.countNoticed(anyString(), anyString())).thenReturn(10);
        assertThat(refusal(message(""))).isEqualTo(ErrorCodes.TOO_MANY_MESSAGES);
    }

    @Test
    void longNotesAndSwitchedOffEmailAreRefused() {
        assertThat(refusal(message("x".repeat(1001)))).isEqualTo(ErrorCodes.INVALID_MESSAGE);
        when(outbox.enabled()).thenReturn(false);
        assertThat(refusal(message(""))).isEqualTo(ErrorCodes.MESSAGES_OFF);
    }
}
