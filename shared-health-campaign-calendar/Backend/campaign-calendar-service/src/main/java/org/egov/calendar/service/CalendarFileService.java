package org.egov.calendar.service;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.ClashStatus;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.ClashRepository;
import org.egov.calendar.repository.ClashRepository.ClashRecord;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.web.models.CampaignSearchCriteria;
import org.egov.calendar.web.models.ClashType;
import org.egov.calendar.web.models.OtherCampaign;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Builds calendar files (.ics):
 * <ul>
 *   <li>one campaign, to download once;</li>
 *   <li>all campaigns of one area, as a link that calendar apps keep checking (a subscription).</li>
 * </ul>
 * One all-day entry per campaign, from its first to its last day. Drafts and failed campaigns are
 * never shown. Cancelled campaigns are shown as cancelled, so calendars that had them remove them.
 */
@Service
@RequiredArgsConstructor
public class CalendarFileService {

    private static final DateTimeFormatter SHORT_DATE = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);

    private final CampaignRepository campaignRepository;
    private final ClashRepository clashRepository;
    private final ClashRuleRepository ruleRepository;
    private final CalendarProperties properties;
    private final TelemetryService telemetry;
    private final CampaignLookup campaignLookup;
    private final org.egov.calendar.validator.CampaignValidator validator;

    /** A finished calendar file and a file name for it. */
    public record CalendarFile(String fileName, String content) {
    }

    /**
     * One campaign.
     *
     * @param idOrSourceId this service's campaign id, or its id in the system it came from
     */
    public CalendarFile campaignFile(String idOrSourceId, String sourceSystem) {
        StoredCampaign campaign = campaignLookup.find(idOrSourceId.trim(), sourceSystem);
        if (campaign == null || !Arrays.asList(CampaignRepository.FEED_STATUSES).contains(campaign.getStatus())) {
            throw new CustomException(ErrorCodes.CAMPAIGN_NOT_FOUND,
                    "No published campaign with id " + idOrSourceId, HttpStatus.NOT_FOUND);
        }
        String content = build(campaign.getName(), List.of(campaign));
        telemetry.recordQuietly(TelemetryService.scope(campaign.getCountryKey()), TelemetryService.CALENDAR_FILE_DOWNLOADED, campaign.getId(), Map.of());
        return new CalendarFile(fileName(campaign.getName()), content);
    }

    /**
     * Every campaign in one place or anywhere under it, never above it. {@code area} is a name path
     * (Nigeria/Plateau/Jos North, or an area key) or an HCM boundary code.
     */
    public CalendarFile areaFeed(String area) {
        if (!StringUtils.hasText(area) || area.length() > 1000) {
            throw new CustomException(ErrorCodes.INVALID_AREA_CODE,
                    "The area is required: a name path such as Nigeria/Plateau/Jos North, or an HCM boundary code");
        }
        String place = CampaignRepository.placeOf(area);
        CalendarProperties.Feed feed = properties.getFeed();
        long since = System.currentTimeMillis() - feed.getPastDays() * ClashRuleEngine.DAY_MS;
        List<StoredCampaign> campaigns = campaignRepository.findForArea(place, since, feed.getMaxCampaigns());
        String label = area.trim();
        String content = build("Health campaigns - " + label, campaigns);
        telemetry.recordQuietly(TelemetryService.scope(org.egov.calendar.service.area.AreaNames.countryKey(place)),
                TelemetryService.CALENDAR_FEED_FETCHED, null, Map.of("area", place, "campaigns", campaigns.size()));
        return new CalendarFile(fileName("campaigns-" + label), content);
    }

    /**
     * Every campaign that matches a search, with the same filters as /v1/campaign/_search (drafts and failed ones
     * left out). Without fromDate, campaigns that ended more than feed.pastDays ago are left out, as in the area
     * feed. At most feed.maxCampaigns, earliest first.
     */
    public CalendarFile searchFile(CampaignSearchCriteria criteria) {
        validator.validateSearch(criteria);
        // a calendar file is public: "my campaigns" needs a sign-in and is not offered here
        criteria.setMine(null);
        criteria.setAddedBy(null);
        CalendarProperties.Feed feed = properties.getFeed();
        if (criteria.getFromDate() == null) {
            criteria.setFromDate(System.currentTimeMillis() - feed.getPastDays() * ClashRuleEngine.DAY_MS);
        }
        List<StoredCampaign> campaigns = campaignRepository.searchForFeed(criteria, feed.getMaxCampaigns());
        String label = searchLabel(criteria);
        String content = build(label.isEmpty() ? "Health campaigns" : "Health campaigns - " + label, campaigns);
        List<String> countries = CampaignRepository.countryKeys(criteria);
        telemetry.recordQuietly(TelemetryService.scope(countries.size() == 1 ? countries.get(0) : null),
                TelemetryService.CALENDAR_FEED_FETCHED, null, Map.of("filtered", true, "campaigns", campaigns.size()));
        return new CalendarFile(fileName(label.isEmpty() ? "campaigns" : "campaigns-" + label), content);
    }

    /** A short name for a search, from its filters: "Nigeria, POLIO, measles". Empty when nothing is filtered. */
    static String searchLabel(CampaignSearchCriteria c) {
        List<String> parts = new ArrayList<>();
        java.util.function.Consumer<String> add = v -> {
            if (StringUtils.hasText(v)) {
                parts.add(v.trim());
            }
        };
        add.accept(c.getCountry());
        if (c.getCountries() != null) {
            c.getCountries().forEach(add);
        }
        add.accept(c.getArea());
        if (c.getProjectTypes() != null) {
            c.getProjectTypes().forEach(add);
        }
        if (c.getOrganisations() != null) {
            c.getOrganisations().forEach(add);
        }
        add.accept(c.getText());
        String label = String.join(", ", parts.stream().distinct().toList());
        return label.length() > 80 ? label.substring(0, 80) : label;
    }

    /** A calendar file with these campaigns (drafts and failed ones left out), for an email. No usage event. */
    public CalendarFile fileFor(String calendarName, List<UUID> campaignIds) {
        List<StoredCampaign> campaigns = campaignRepository.findByIds(campaignIds).stream()
                .filter(c -> Arrays.asList(CampaignRepository.FEED_STATUSES).contains(c.getStatus()))
                .sorted(java.util.Comparator.comparingLong(StoredCampaign::getStartDate))
                .toList();
        return new CalendarFile(fileName(calendarName), build(calendarName, campaigns));
    }

    private String build(String calendarName, List<StoredCampaign> campaigns) {
        ZoneId zone = ZoneId.of(properties.getTimezone());
        List<UUID> ids = campaigns.stream().map(StoredCampaign::getId).toList();
        Map<UUID, List<String>> areas = areaNames(campaigns);
        Map<UUID, List<String>> notes = new HashMap<>();
        Map<UUID, Boolean> hasClash = new HashMap<>();
        for (ClashRecord clash : clashRepository.findOpenForCampaigns(ids)) {
            for (UUID side : List.of(clash.lowId(), clash.highId())) {
                if (ids.contains(side)) {
                    OtherCampaign other = side.equals(clash.lowId()) ? clash.high() : clash.low();
                    notes.computeIfAbsent(side, k -> new ArrayList<>()).add(clashNote(clash, other, zone));
                    // an open flag, or one an owner confirmed as a clash, marks the entry
                    if (clash.status() == ClashStatus.OPEN || clash.status() == ClashStatus.CONFIRMED_CLASH) {
                        hasClash.put(side, true);
                    }
                }
            }
        }

        List<IcsWriter.Event> events = new ArrayList<>();
        for (StoredCampaign c : campaigns) {
            List<String> campaignAreas = areas.getOrDefault(c.getId(), List.of());
            String description = description(c, campaignAreas, notes.getOrDefault(c.getId(), List.of()));
            String location = String.join(", ", campaignAreas.stream()
                    .limit(properties.getFeed().getMaxAreasInDescription()).toList());
            events.add(new IcsWriter.Event(
                    c.getId() + "-1@campaign-calendar",
                    day(c.getStartDate(), zone),
                    day(c.getEndDate(), zone),
                    (hasClash.getOrDefault(c.getId(), false) ? "⚠ " : "") + c.getName(),
                    description,
                    location,
                    "CANCELLED".equals(c.getStatus()),
                    c.getLastModifiedTime()));
        }
        return IcsWriter.write(calendarName, events, Instant.now(), properties.getFeed().getRefreshHours());
    }

    private String description(StoredCampaign c, List<String> areas, List<String> notes) {
        int max = properties.getFeed().getMaxAreasInDescription();
        StringBuilder sb = new StringBuilder();
        sb.append("Type: ").append(c.getProjectType()).append('\n');
        if (c.getOrganisationName() != null) {
            sb.append("Organisation: ").append(c.getOrganisationName()).append('\n');
        }
        sb.append("Status: ").append(c.getStatus().toLowerCase(Locale.ROOT)).append('\n');
        sb.append("Source: ").append(c.getSourceSystem()).append('\n');
        if (!areas.isEmpty()) {
            sb.append("Areas: ").append(String.join(", ", areas.stream().limit(max).toList()));
            if (areas.size() > max) {
                sb.append(" and ").append(areas.size() - max).append(" more");
            }
            sb.append('\n');
        }
        if (c.getActivities() != null && !c.getActivities().isEmpty()) {
            ZoneId zone = ZoneId.of(properties.getTimezone());
            sb.append("What happens (told by the campaign team):\n");
            for (org.egov.calendar.domain.Activity a : c.getActivities()) {
                String first = SHORT_DATE.format(Instant.ofEpochMilli(a.startDate()).atZone(zone));
                String last = SHORT_DATE.format(Instant.ofEpochMilli(a.endDate()).atZone(zone));
                sb.append("- ").append(first.equals(last) ? first : first + " to " + last).append(": ")
                        .append(a.what()).append('\n');
            }
        }
        if (!notes.isEmpty()) {
            sb.append('\n');
            notes.forEach(n -> sb.append(n).append('\n'));
        }
        return sb.toString().trim();
    }

    /** A short sentence about one flag, for example "⚠ Overlaps with Polio NID (WHO) in Moma, 3 Feb 2027 to 8 Feb 2027 (strong match, 91%) - not decided yet". */
    private String clashNote(ClashRecord clash, OtherCampaign other, ZoneId zone) {
        String who = other.getCampaignName() + (other.getOrganisationName() != null
                ? " (" + other.getOrganisationName() + ")" : "");
        String where = clash.sharedBoundaries().isEmpty() ? "" : " in " + String.join(", ",
                clash.sharedBoundaries().stream().limit(3).map(CalendarFileService::lastName).toList());
        String score = clash.matchScore() == null ? "" : " (" + ("STRONG".equals(clash.strength()) ? "strong" : "good")
                + " match, " + clash.matchScore() + "%)";
        String what = "⚠ Overlaps with " + who + where
                + (clash.overlapStart() != null ? range(clash, zone) : ", " + clash.gapDays() + " days apart") + score;
        String status = switch (clash.status()) {
            case OPEN -> "not decided yet";
            case CONFIRMED_CLASH -> "confirmed as a clash";
            case COMBINE_PROPOSED -> "combining suggested";
            case COMBINED -> "agreed to combine";
            case RESOLVED -> "closed";
            case ENDED -> "ended";
        };
        return what + " - " + status;
    }

    /** The places each campaign names, finest first: area names when known, else its HCM codes at the check level. */
    private Map<UUID, List<String>> areaNames(List<StoredCampaign> campaigns) {
        List<UUID> ids = campaigns.stream().map(StoredCampaign::getId).toList();
        Map<UUID, List<String>> out = new HashMap<>();
        Map<UUID, List<org.egov.calendar.service.match.PlaceResolver.Listed>> listed = campaignRepository.findListedAreas(ids);
        List<UUID> byCode = new ArrayList<>();
        for (UUID id : ids) {
            List<org.egov.calendar.service.match.PlaceResolver.Listed> l = listed.get(id);
            if (l == null || l.isEmpty()) {
                byCode.add(id);
                continue;
            }
            out.put(id, org.egov.calendar.service.match.PlaceResolver.leaves(l).stream()
                    .map(x -> lastName(x.key())).sorted().toList());
        }
        if (!byCode.isEmpty()) {
            String level = ruleRepository.findSetting(null).checkBoundaryType();
            out.putAll(campaignRepository.findBoundaryCodes(byCode, level));
        }
        return out;
    }

    /** "nigeria/plateau/jos north" becomes "Jos North"; a code stays as it is. */
    public static String lastName(String key) {
        if (key == null || !key.contains("/")) {
            return key;
        }
        String last = key.substring(key.lastIndexOf('/') + 1);
        StringBuilder sb = new StringBuilder();
        for (String w : last.split(" ")) {
            if (!w.isEmpty()) {
                sb.append(sb.length() == 0 ? "" : " ").append(Character.toUpperCase(w.charAt(0))).append(w.substring(1));
            }
        }
        return sb.toString();
    }

    private static String range(ClashRecord clash, ZoneId zone) {
        if (clash.overlapStart() == null) {
            return "";
        }
        return ", " + SHORT_DATE.format(day(clash.overlapStart(), zone)) + " to "
                + SHORT_DATE.format(day(clash.overlapEnd(), zone));
    }

    private static LocalDate day(long epochMs, ZoneId zone) {
        return LocalDate.ofInstant(Instant.ofEpochMilli(epochMs), zone);
    }

    private static String fileName(String name) {
        String cleaned = name.replaceAll("[^A-Za-z0-9_-]+", "-").replaceAll("-{2,}", "-").replaceAll("^-|-$", "");
        if (cleaned.isEmpty()) {
            cleaned = "campaign";
        }
        return (cleaned.length() > 60 ? cleaned.substring(0, 60) : cleaned) + ".ics";
    }
}
