package org.egov.calendar.service.notify;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.SourceKind;
import org.egov.calendar.domain.Stage;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.ClashRepository;
import org.egov.calendar.repository.ClashRepository.ClashRecord;
import org.egov.calendar.repository.EmailRepository;
import org.egov.calendar.repository.SubscriptionRepository;
import org.egov.calendar.repository.SubscriptionRepository.Subscription;
import org.egov.calendar.service.CalendarFileService;
import org.egov.calendar.service.TelemetryService;
import org.egov.calendar.service.match.MatchEngine;
import org.egov.calendar.web.models.MatchDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Who is told what, by email (overlap rules 10 and 11, and the brief's "at least one notification"):
 * <ul>
 *   <li>Owners: one email when a flag starts (a campaign's owner gets one email listing up to 3 flags, strongest
 *       first), one reminder before the earlier start date, and one more only when a good match becomes strong.
 *       Nothing when a flag clears.</li>
 *   <li>People signed up for a place: flags whose shared areas are in that place, and new campaigns there.</li>
 * </ul>
 * Emails are written in the caller's transaction and sent afterwards. Nobody is told the same thing twice.
 */
@Service
@RequiredArgsConstructor
public class NotificationService {

    public static final String STARTED = "STARTED";
    public static final String STRONG = "STRONG";
    public static final String REMINDER = "REMINDER";
    public static final String NEW_CAMPAIGN = "NEW_CAMPAIGN";

    public static final String KIND_FLAG = "FLAG";
    public static final String KIND_STRONG = "FLAG_STRONG";
    public static final String KIND_REMINDER = "REMINDER";
    public static final String KIND_AREA_FLAG = "AREA_FLAG";
    public static final String KIND_NEW_CAMPAIGN = "NEW_CAMPAIGN";
    public static final String KIND_VERIFY = "VERIFY";

    private final EmailRepository emailRepository;
    private final EmailOutbox outbox;
    private final EmailTokens tokens;
    private final ClashRepository clashRepository;
    private final CampaignRepository campaignRepository;
    private final SubscriptionRepository subscriptionRepository;
    private final CalendarFileService calendarFiles;
    private final CalendarProperties properties;
    private final org.egov.calendar.service.CampaignTypeService campaignTypes;

    /** One flag for one owner: which campaign is theirs. */
    private record OwnerItem(ClashRecord clash, UUID mine) {
    }

    /**
     * After a campaign's flags were saved. Must run in the same transaction.
     *
     * @param started flags that are new or came back
     * @param rose    flags that went from a good to a strong match
     * @param cleared flags that closed: they are news again if they come back
     */
    public void onFlags(List<UUID> started, List<UUID> rose, List<UUID> cleared) {
        emailRepository.forget(cleared);
        if (started.isEmpty() && rose.isEmpty() && cleared.isEmpty()) {
            return;
        }
        Map<UUID, ClashRecord> clashes = clashRepository.findByIds(distinct(distinct(started, rose), cleared)).stream()
                .collect(Collectors.toMap(ClashRecord::id, Function.identity()));
        long now = System.currentTimeMillis();
        // owners hear about each campaign's best match only (rules, step 9): a new flag, a stronger one, or one that
        // cleared can each change which match is best, and when the best clears the next best is sent
        ownerEmails(STARTED, sidesOf(clashes.values()), Set.of(), now);
        List<ClashRecord> roseFlags = rose.stream().map(clashes::get).filter(java.util.Objects::nonNull).toList();
        ownerEmails(STRONG, sidesOf(roseFlags), Set.copyOf(rose), now);
        List<ClashRecord> startedFlags = started.stream().map(clashes::get).filter(java.util.Objects::nonNull).toList();
        areaEmails(startedFlags, campaignsOf(startedFlags), now);
    }

    /** A campaign now in the calendar (added, or published from a draft): tell people signed up for its places. */
    public void onCampaignListed(StoredCampaign c, List<String> listedAreaKeys, List<String> codes) {
        ZoneId zone = zone();
        if (MatchEngine.day(c.getEndDate(), zone).isBefore(LocalDate.now(zone))) {
            return;
        }
        Set<String> places = new LinkedHashSet<>(codes);
        listedAreaKeys.forEach(k -> places.addAll(withAncestors(k)));
        List<Subscription> subs = subscriptionRepository.findVerifiedForPlaces(places);
        if (subs.isEmpty()) {
            return;
        }
        long now = System.currentTimeMillis();
        String owner = EmailTokens.normalise(c.getOwnerEmail());
        CalendarFileService.CalendarFile file = null;
        for (Subscription s : subs) {
            String to = EmailTokens.normalise(s.email());
            if (to.equals(owner) || !emailRepository.markNoticed(c.getId(), EmailTokens.recipientHash(to), NEW_CAMPAIGN, now)) {
                continue;
            }
            if (file == null) {
                file = calendarFiles.fileFor(c.getName(), List.of(c.getId()));
            }
            EmailComposer.Text text = EmailComposer.newCampaign(s.placeName(), line(c), campaignTypes.nameOf(c.getCampaignType()),
                    outbox.link("/v1/calendar/campaign/" + c.getId() + ".ics"), unsubscribeLink(s.id()));
            outbox.write(KIND_NEW_CAMPAIGN, to, text, file.fileName(), file.content(), unsubscribeLink(s.id()),
                    TelemetryService.scope(c.getCountryKey()));
        }
    }

    /**
     * The reminder before the earlier start date (rule 11): flags that are still open whose earlier campaign starts
     * within reminderDaysBefore days. Owners only. Returns the number of emails written.
     */
    @Transactional
    public int sendReminders() {
        ZoneId zone = zone();
        LocalDate today = LocalDate.now(zone);
        long from = today.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli();
        long to = today.plusDays(properties.getMail().getReminderDaysBefore() + 1L).atStartOfDay(zone).toInstant().toEpochMilli() - 1;
        List<ClashRecord> due = clashRepository.findOpenStartingBetween(from, to);
        if (due.isEmpty()) {
            return 0;
        }
        return ownerEmails(REMINDER, sidesOf(due), due.stream().map(ClashRecord::id).collect(Collectors.toSet()),
                System.currentTimeMillis());
    }

    // ---------------------------------------------------------------------------------------------- owners

    /**
     * Owner emails (rules, step 9): each campaign's owner hears about its best open match only, best being the
     * highest score, then the other campaign still being planned, then the one that starts sooner. Other matches
     * are not listed; one becomes the best when the best clears, and is sent then. One email per owner address,
     * across all their campaigns.
     *
     * @param campaignIds campaigns whose best match may be news
     * @param only        when not empty, a best match is sent only if it is one of these (strong or due flags)
     */
    private int ownerEmails(String notice, Collection<UUID> campaignIds, Set<UUID> only, long now) {
        if (campaignIds.isEmpty()) {
            return 0;
        }
        List<ClashRecord> open = clashRepository.findOpenForCampaigns(new ArrayList<>(campaignIds));
        if (open.isEmpty()) {
            return 0;
        }
        Map<UUID, StoredCampaign> campaigns = campaignsOf(open);
        LocalDate today = LocalDate.now(zone());
        Map<String, List<OwnerItem>> byOwner = new LinkedHashMap<>();
        for (UUID mine : campaignIds) {
            StoredCampaign c = campaigns.get(mine);
            if (c == null || c.getOwnerEmail() == null || c.isOwnerEmailOptout()) {
                continue;
            }
            ClashRecord f = open.stream().filter(x -> x.lowId().equals(mine) || x.highId().equals(mine))
                    .min(bestFirst(mine, campaigns, today)).orElse(null);
            if (f == null || (!only.isEmpty() && !only.contains(f.id()))) {
                continue;
            }
            String to = EmailTokens.normalise(c.getOwnerEmail());
            String hash = EmailTokens.recipientHash(to);
            if (byOwner.getOrDefault(to, List.of()).stream().anyMatch(i -> i.clash().id().equals(f.id()))) {
                continue; // both sides of one flag belong to this owner: one line is enough
            }
            if (!emailRepository.markNoticed(f.id(), hash, notice, now)) {
                continue;
            }
            if (notice.equals(STARTED) && "STRONG".equals(f.strength())) {
                // already strong: there is no later "now strong" email
                emailRepository.markNoticed(f.id(), hash, STRONG, now);
            }
            byOwner.computeIfAbsent(to, k -> new ArrayList<>()).add(new OwnerItem(f, mine));
        }
        int written = 0;
        int max = Math.max(1, properties.getMail().getMaxFlagsPerEmail());
        for (Map.Entry<String, List<OwnerItem>> e : byOwner.entrySet()) {
            String to = e.getKey();
            List<OwnerItem> items = new ArrayList<>(e.getValue());
            items.sort(Comparator.comparing((OwnerItem i) -> i.clash().matchScore() == null ? 0 : -i.clash().matchScore()));
            List<OwnerItem> shown = items.subList(0, Math.min(max, items.size()));
            List<UUID> mineIds = items.stream().map(OwnerItem::mine).distinct().toList();
            boolean several = mineIds.size() > 1;
            List<EmailComposer.FlagLine> lines = shown.stream().map(i -> flagLine(i, campaigns, several)).toList();
            EmailComposer.OwnerReason reason = switch (notice) {
                case STRONG -> EmailComposer.OwnerReason.STRONG;
                case REMINDER -> EmailComposer.OwnerReason.REMINDER;
                default -> EmailComposer.OwnerReason.STARTED;
            };
            List<EmailComposer.OwnCampaign> own = mineIds.stream().map(id -> new EmailComposer.OwnCampaign(
                    line(campaigns.get(id)),
                    outbox.link("/v1/calendar/campaign/" + id + ".ics"),
                    outbox.link("/v1/subscriptions/_stopOwnerEmails?c=" + id + "&t=" + tokens.sign("owner", id.toString()))))
                    .toList();
            String area = shown.get(0).clash().sharedBoundaries().isEmpty() ? "your area"
                    : CalendarFileService.lastName(shown.get(0).clash().sharedBoundaries().get(0));
            EmailComposer.Text text = EmailComposer.ownerFlags(reason, own, area, lines, items.size() - shown.size());
            List<UUID> inFile = new ArrayList<>(mineIds);
            shown.forEach(i -> inFile.add(other(i.clash(), i.mine())));
            StoredCampaign first = campaigns.get(mineIds.get(0));
            CalendarFileService.CalendarFile file = calendarFiles.fileFor(first.getName(), inFile.stream().distinct().toList());
            outbox.write(notice.equals(STRONG) ? KIND_STRONG : notice.equals(REMINDER) ? KIND_REMINDER : KIND_FLAG,
                    to, text, file.fileName(), file.content(), own.get(0).stopLink(), TelemetryService.scope(first.getCountryKey()));
            written++;
        }
        return written;
    }

    private EmailComposer.FlagLine flagLine(OwnerItem i, Map<UUID, StoredCampaign> campaigns, boolean several) {
        ClashRecord f = i.clash();
        UUID otherId = other(f, i.mine());
        StoredCampaign other = campaigns.get(otherId);
        MatchDetail d = f.scoreDetail();
        String headline = headline(f);
        List<String> mine = d != null && d.getMessages() != null && d.getMessages().get(i.mine().toString()) != null
                ? d.getMessages().get(i.mine().toString()) : List.of(headline);
        return new EmailComposer.FlagLine(line(other), headline, mine,
                d == null || d.getSuggestion() == null ? List.of(f.reason() == null ? "" : f.reason()) : d.getSuggestion(),
                areaNames(f.sharedBoundaries()), other.getOwnerEmail(),
                several ? campaigns.get(i.mine()).getName() : null);
    }

    // ---------------------------------------------------------------------------------------------- areas

    private void areaEmails(List<ClashRecord> flags, Map<UUID, StoredCampaign> campaigns, long now) {
        if (flags.isEmpty()) {
            return;
        }
        Map<UUID, Set<String>> placesOf = new HashMap<>();
        Set<String> all = new LinkedHashSet<>();
        for (ClashRecord f : flags) {
            Set<String> p = new LinkedHashSet<>();
            f.sharedBoundaries().forEach(s -> p.addAll(withAncestors(s)));
            placesOf.put(f.id(), p);
            all.addAll(p);
        }
        int max = Math.max(1, properties.getMail().getMaxFlagsPerEmail());
        for (Subscription s : subscriptionRepository.findVerifiedForPlaces(all)) {
            String to = EmailTokens.normalise(s.email());
            String hash = EmailTokens.recipientHash(to);
            List<ClashRecord> mine = flags.stream()
                    .filter(f -> placesOf.get(f.id()).contains(s.place()))
                    .filter(f -> emailRepository.markNoticed(f.id(), hash, STARTED, now))
                    .sorted(Comparator.comparing((ClashRecord f) -> f.matchScore() == null ? 0 : -f.matchScore()))
                    .toList();
            if (mine.isEmpty()) {
                continue;
            }
            List<ClashRecord> shown = mine.subList(0, Math.min(max, mine.size()));
            List<EmailComposer.AreaFlagLine> lines = shown.stream().map(f -> new EmailComposer.AreaFlagLine(headline(f),
                    line(campaigns.get(f.lowId())), line(campaigns.get(f.highId())),
                    f.scoreDetail() == null || f.scoreDetail().getSuggestion() == null ? List.of() : f.scoreDetail().getSuggestion(),
                    areaNames(f.sharedBoundaries()))).toList();
            String unsubscribe = unsubscribeLink(s.id());
            EmailComposer.Text text = EmailComposer.areaFlags(s.placeName(), lines, mine.size() - shown.size(), unsubscribe);
            List<UUID> inFile = new ArrayList<>();
            shown.forEach(f -> {
                inFile.add(f.lowId());
                inFile.add(f.highId());
            });
            CalendarFileService.CalendarFile file = calendarFiles.fileFor("Campaigns in " + EmailComposer.lastPart(s.placeName()),
                    inFile.stream().distinct().toList());
            outbox.write(KIND_AREA_FLAG, to, text, file.fileName(), file.content(), unsubscribe,
                    TelemetryService.scope(org.egov.calendar.service.area.AreaNames.countryKey(s.place())));
        }
    }

    // ---------------------------------------------------------------------------------------------- helpers

    /** Best match first for one campaign: highest score, then the other one still planned, then it starts sooner. */
    private Comparator<ClashRecord> bestFirst(UUID mine, Map<UUID, StoredCampaign> campaigns, LocalDate today) {
        return Comparator.comparingInt((ClashRecord f) -> f.matchScore() == null ? 0 : -f.matchScore())
                .thenComparingInt(f -> stillPlanned(campaigns.get(other(f, mine)), today) ? 0 : 1)
                .thenComparingLong(f -> {
                    StoredCampaign o = campaigns.get(other(f, mine));
                    return o == null ? Long.MAX_VALUE : o.getStartDate();
                })
                .thenComparing(ClashRecord::id);
    }

    private boolean stillPlanned(StoredCampaign c, LocalDate today) {
        if (c == null) {
            return false;
        }
        ZoneId zone = zone();
        Stage owner = Stage.ownerChoice(c.getOwnerStage(), SourceKind.of(c.getSourceSystem()));
        return owner == Stage.PLANNED && MatchEngine.day(c.getStartDate(), zone).isAfter(today);
    }

    private static List<UUID> sidesOf(Collection<ClashRecord> flags) {
        Set<UUID> out = new LinkedHashSet<>();
        flags.forEach(f -> {
            out.add(f.lowId());
            out.add(f.highId());
        });
        return new ArrayList<>(out);
    }

    private String unsubscribeLink(UUID subscriptionId) {
        return outbox.link("/v1/subscriptions/_unsubscribe?s=" + subscriptionId + "&t="
                + tokens.sign("unsubscribe", subscriptionId.toString()));
    }

    private Map<UUID, StoredCampaign> campaignsOf(java.util.Collection<ClashRecord> flags) {
        List<UUID> ids = flags.stream().flatMap(f -> java.util.stream.Stream.of(f.lowId(), f.highId())).distinct().toList();
        return campaignRepository.findByIds(ids).stream().collect(Collectors.toMap(StoredCampaign::getId, Function.identity()));
    }

    private EmailComposer.CampaignLine line(StoredCampaign c) {
        ZoneId zone = zone();
        return new EmailComposer.CampaignLine(c.getName(), c.getOrganisationName(),
                MatchEngine.day(c.getStartDate(), zone), MatchEngine.day(c.getEndDate(), zone));
    }

    private static String headline(ClashRecord f) {
        if (f.matchScore() == null) {
            return "Overlap";
        }
        return ("STRONG".equals(f.strength()) ? "Strong match" : "Good match") + " (" + f.matchScore() + "%)";
    }

    private static UUID other(ClashRecord f, UUID mine) {
        return f.lowId().equals(mine) ? f.highId() : f.lowId();
    }

    private static List<String> areaNames(List<String> shared) {
        return shared.stream().limit(5).map(CalendarFileService::lastName).toList();
    }

    /** "nigeria/plateau/jos north" and every place above it; an HCM code is only itself. */
    static List<String> withAncestors(String key) {
        if (key == null || !key.contains("/")) {
            return key == null ? List.of() : List.of(key);
        }
        List<String> out = new ArrayList<>();
        String k = key;
        while (true) {
            out.add(k);
            int i = k.lastIndexOf('/');
            if (i < 0) {
                return out;
            }
            k = k.substring(0, i);
        }
    }

    private static List<UUID> distinct(List<UUID> a, List<UUID> b) {
        Set<UUID> out = new LinkedHashSet<>(a);
        out.addAll(b);
        return new ArrayList<>(out);
    }

    private ZoneId zone() {
        return ZoneId.of(properties.getTimezone());
    }
}
