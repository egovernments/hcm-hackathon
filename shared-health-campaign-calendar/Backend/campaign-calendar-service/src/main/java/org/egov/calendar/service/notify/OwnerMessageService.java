package org.egov.calendar.service.notify;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.EmailRepository;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.CalendarFileService;
import org.egov.calendar.service.CampaignTypeService;
import org.egov.calendar.service.ClashService;
import org.egov.calendar.service.TelemetryService;
import org.egov.calendar.service.match.MatchEngine;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.ClashMessageRequest;
import org.egov.calendar.web.models.ClashResult;
import org.egov.calendar.web.models.MatchDetail;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * "Send a Message": a signed-in partner writes to the owner of a campaign that overlaps with theirs. The overlap is
 * worked out here again, so a message can only go to a campaign that really matches, and what the email says about
 * the match is this service's own. Nothing is sent unless the partner agreed to share both their campaign and their
 * contact. The owner's address is never given to the sender; the owner replies to the sender directly.
 */
@Service
@RequiredArgsConstructor
public class OwnerMessageService {

    public static final String KIND_MESSAGE = "MESSAGE";
    static final int MAX_NOTE_CHARS = 1000;

    private final ClashService clashService;
    private final CampaignRepository campaignRepository;
    private final EmailRepository emailRepository;
    private final EmailOutbox outbox;
    private final EmailTokens tokens;
    private final CampaignTypeService campaignTypes;
    private final CalendarProperties properties;

    /** Writes the email down; it goes out within seconds. Returns the organisation it went to, or null when not given. */
    @Transactional
    public String send(User sender, CampaignDetails details, ClashMessageRequest.Message message) {
        String note = clean(message == null ? null : message.getNote());
        Map<String, String> errors = new LinkedHashMap<>();
        if (details == null) {
            errors.put(ErrorCodes.MISSING_CAMPAIGN_DETAILS, "CampaignDetails is required");
        }
        if (message == null || !StringUtils.hasText(message.getOtherCampaignId())) {
            errors.put(ErrorCodes.INVALID_MESSAGE, "Message.otherCampaignId is required");
        } else if (note.length() > MAX_NOTE_CHARS) {
            errors.put(ErrorCodes.INVALID_MESSAGE, "Message.note can have at most " + MAX_NOTE_CHARS + " characters");
        }
        if (message != null && !(message.isShareCampaign() && message.isShareContact())) {
            errors.put(ErrorCodes.CONSENT_REQUIRED, "Agree to share your campaign details and your name and email first");
        }
        if (!errors.isEmpty()) {
            throw new CustomException(errors);
        }
        if (!outbox.enabled()) {
            throw new CustomException(ErrorCodes.MESSAGES_OFF, "This calendar does not send emails", HttpStatus.SERVICE_UNAVAILABLE);
        }

        // the sender's own organisation, whatever the request says
        details.setOrganisationName(sender.organisation());
        String otherId = message.getOtherCampaignId().trim();
        ClashResult match = clashService.check(null, details, false).getResults().stream()
                .filter(r -> r.getOtherCampaign() != null && otherId.equals(r.getOtherCampaign().getId()))
                .findFirst().orElseThrow(() -> new CustomException(ErrorCodes.NOT_OVERLAPPING,
                        "That campaign does not overlap with yours (any more). Check your campaign again."));
        UUID id = UUID.fromString(match.getOtherCampaign().getId());
        StoredCampaign other = campaignRepository.findByIds(List.of(id)).stream().findFirst().orElse(null);
        if (other == null || !StringUtils.hasText(other.getOwnerEmail()) || other.isOwnerEmailOptout()) {
            throw new CustomException(ErrorCodes.NO_CONTACT, "This organisation does not take messages about this campaign",
                    HttpStatus.CONFLICT);
        }
        String from = EmailTokens.normalise(sender.email());
        String to = EmailTokens.normalise(other.getOwnerEmail());
        if (to.equals(from)) {
            throw new CustomException(ErrorCodes.INVALID_MESSAGE, "This is your own campaign");
        }

        // one message a day about a campaign, and a few a day in all, per sender
        long now = System.currentTimeMillis();
        String today = "MSG" + LocalDate.now(zone());
        String senderHash = EmailTokens.recipientHash(from);
        if (emailRepository.countNoticed(senderHash, today) >= properties.getMail().getMaxMessagesPerDay()) {
            throw new CustomException(ErrorCodes.TOO_MANY_MESSAGES, "You have sent many messages today. Try again tomorrow.",
                    HttpStatus.TOO_MANY_REQUESTS);
        }
        if (!emailRepository.markNoticed(id, senderHash, today, now)) {
            throw new CustomException(ErrorCodes.ALREADY_MESSAGED, "You already sent a message about this campaign today",
                    HttpStatus.CONFLICT);
        }

        MatchDetail d = match.getMatch();
        List<String> lines = d != null && d.getMessages() != null && d.getMessages().get(otherId) != null
                ? d.getMessages().get(otherId) : List.of();
        String typeName = campaignTypes.nameOf(campaignTypes.resolve(details.getProjectType(), true).code());
        String stop = outbox.link("/v1/subscriptions/_stopOwnerEmails?c=" + id + "&t=" + tokens.sign("owner", id.toString()));
        EmailComposer.Text text = EmailComposer.partnerMessage(
                new EmailComposer.Sender(sender.name(), sender.organisation(), from),
                new EmailComposer.CampaignLine(StringUtils.hasText(details.getCampaignName()) ? details.getCampaignName().trim()
                        : typeName, sender.organisation(), day(details.getStartDate()), day(details.getEndDate())),
                typeName,
                new EmailComposer.CampaignLine(other.getName(), other.runBy(), day(other.getStartDate()),
                        day(other.getEndDate())),
                lines,
                match.getSharedBoundaries() == null ? List.of()
                        : match.getSharedBoundaries().stream().limit(10).map(CalendarFileService::lastName).toList(),
                note, stop);
        outbox.writeReplyable(KIND_MESSAGE, to, from, text, stop, TelemetryService.scope(other.getCountryKey()));
        return other.runBy();
    }

    /** Plain text only: line breaks stay, other control characters go. */
    static String clean(String note) {
        return note == null ? "" : note.replace("\r\n", "\n").replaceAll("[\\p{Cntrl}&&[^\n]]", " ").trim();
    }

    private LocalDate day(Long time) {
        return MatchEngine.day(time, zone());
    }

    private ZoneId zone() {
        return ZoneId.of(properties.getTimezone());
    }
}
