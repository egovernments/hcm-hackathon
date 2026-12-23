package org.egov.calendar.service;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.ClashSetting;
import org.egov.calendar.domain.DeliveryWindow;
import org.egov.calendar.domain.SourceKind;
import org.egov.calendar.domain.Stage;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.service.match.MatchEngine;
import org.egov.calendar.service.match.PlaceResolver;
import org.egov.calendar.service.match.PlaceResolver.Listed;
import org.egov.calendar.service.match.PlaceResolver.Places;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.BusyAreaNotice;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.ClashCheckResponse;
import org.egov.calendar.web.models.ClashResult;
import org.egov.calendar.web.models.ClashSummary;
import org.egov.calendar.web.models.ClashType;
import org.egov.calendar.web.models.MatchDetail;
import org.egov.calendar.web.models.OverlapWindow;
import org.egov.calendar.web.models.RequestInfo;
import org.egov.calendar.web.models.WarningDetail;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Checks one campaign against the others in the shared calendar with the overlap rules ("Flagged_overlap_cases"):
 * any tenant, cluster or partner. A flag is raised only from the country's cut-off (60% by default); campaigns
 * below it still show on the calendar. The check itself saves nothing.
 */
@Service
@RequiredArgsConstructor
public class ClashService {

    /** How the checked campaign is named in score details before it has an id of its own. */
    public static final String THIS_CAMPAIGN = "this";

    private static final int MAX_BUSY_MONTHS = 12;
    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.ENGLISH);

    private final CampaignValidator validator;
    private final CampaignRepository campaignRepository;
    private final ClashRuleRepository ruleRepository;
    private final AreaRepository areaRepository;
    private final PlaceResolver placeResolver;
    private final SavedClashService savedClashService;
    private final CampaignMapper mapper;
    private final CalendarProperties properties;
    private final CampaignTypeService campaignTypes;

    /**
     * Result of one check.
     *
     * @param complete false when there were more campaigns to compare than the limit allows
     */
    public record CheckRun(ClashCheckResponse response, boolean complete) {
    }

    /** The rules that apply to a campaign, the places it covers at their check level, and its campaign type. */
    public record Resolved(ClashSetting setting, Places places, CampaignTypeService.Resolved type) {
    }

    /** The preview check called by workbench-ui while a campaign is created or edited. */
    public ClashCheckResponse check(RequestInfo requestInfo, CampaignDetails details) {
        validator.validateForCheck(details);
        UUID savedId = StringUtils.hasText(details.getId())
                ? campaignRepository.findIdBySource(CampaignMapper.sourceSystem(details), details.getId().trim()).orElse(null)
                : null;
        Resolved resolved = resolve(details);
        ClashCheckResponse response = run(requestInfo, details, resolved, savedId,
                properties.getClash().getMaxSharedBoundariesInResponse()).response();
        if (savedId != null) {
            // an edit of a saved campaign: show which results are already saved and their status
            savedClashService.markSaved(savedId, response.getResults());
        }
        return response;
    }

    /** Marks the results that are the signed-in partner's own campaigns: there is nobody else to write to. */
    public void markOwn(ClashCheckResponse response, String email) {
        List<org.egov.calendar.web.models.OtherCampaign> others = response.getResults() == null || !StringUtils.hasText(email)
                ? List.of() : response.getResults().stream().map(ClashResult::getOtherCampaign)
                .filter(o -> o != null && Boolean.TRUE.equals(o.getContactable())).toList();
        if (others.isEmpty()) {
            return;
        }
        java.util.Set<String> own = campaignRepository.findByIds(others.stream().map(o -> UUID.fromString(o.getId())).distinct().toList())
                .stream().filter(c -> c.getOwnerEmail() != null && c.getOwnerEmail().trim().equalsIgnoreCase(email.trim()))
                .map(c -> c.getId().toString()).collect(java.util.stream.Collectors.toSet());
        others.stream().filter(o -> own.contains(o.getId())).forEach(o -> {
            o.setYours(true);
            o.setContactable(false);
        });
    }

    /**
     * The places of a campaign: names from its area list (or its HCM codes looked up in the area list), at the
     * check level of its country. Codes with no area list are compared as codes.
     */
    public Resolved resolve(CampaignDetails details) {
        // the type first: a partner's type must be on the list, so a wrong one is refused before anything else
        CampaignTypeService.Resolved type = campaignTypes.resolve(details.getProjectType(),
                SourceKind.of(details.getSourceSystem()) == SourceKind.HCM);
        ClashSetting setting = ruleRepository.findSetting(null);
        Places places = placeResolver.resolve(details, setting.checkBoundaryType());
        if (places.countryKey() != null) {
            ClashSetting own = ruleRepository.findSetting(places.countryKey());
            if (!own.checkBoundaryType().equalsIgnoreCase(setting.checkBoundaryType())) {
                places = placeResolver.resolve(details, own.checkBoundaryType());
            }
            setting = own;
        }
        return new Resolved(setting, places, type);
    }

    /**
     * Runs the rules for already-validated details.
     *
     * @param savedId           this service's id of the campaign when it is saved, else null
     * @param sharedBoundaryCap how many shared places to keep per result
     */
    CheckRun run(RequestInfo requestInfo, CampaignDetails details, Resolved resolved, UUID savedId,
                 int sharedBoundaryCap) {
        ClashSetting setting = resolved.setting();
        Places places = resolved.places();
        List<WarningDetail> warnings = new ArrayList<>();
        places.warnings().forEach(w -> warnings.add(warning(WARN_AREA_NOTE, Map.of(), w)));
        CampaignTypeService.Resolved type = resolved.type();
        if (type != null && !type.listed()) {
            warnings.add(warning(WARN_TYPE_NOT_IN_LIST, Map.of("projectType", type.name()), "The project type '"
                    + type.name() + "' is not in the campaign type list, so it is compared only with campaigns of the "
                    + "same project type. Ask the administrator to add it as another name of a listed type."));
        }

        if (places.countryOnly()) {
            // rules, step 8: no flag, so that every campaign does not match every other
            return new CheckRun(response(requestInfo, setting, new ArrayList<>(), warnings, null), true);
        }
        if (places.indexKeys().isEmpty()) {
            if (!places.countryOnly()) {
                warnings.add(warning(WARN_NO_BOUNDARY_AT_CHECK_LEVEL, Map.of("areaLevel", setting.checkBoundaryType()),
                        "No area at or below '" + setting.checkBoundaryType() + "' was given, so nothing was compared. "
                        + "Send the campaign's areas down to that level."));
            }
            return new CheckRun(response(requestInfo, setting, new ArrayList<>(), warnings, null), true);
        }

        ZoneId zone = ZoneId.of(properties.getTimezone());
        LocalDate today = LocalDate.now(zone);
        DeliveryWindow days = mapper.campaignDays(details);
        String subjectKey = savedId != null ? savedId.toString() : THIS_CAMPAIGN;
        String typeCode = type == null ? CampaignTypeService.key(details.getProjectType()) : type.code();
        MatchEngine.Side subject = new MatchEngine.Side(trim(details.getCampaignName()),
                MatchEngine.origin(CampaignMapper.sourceSystem(details), details.getTenantId()),
                trim(details.getSeriesId()), SourceKind.of(details.getSourceSystem()),
                Stage.ownerChoice(details.getStage(), SourceKind.of(details.getSourceSystem())),
                MatchEngine.day(days.start(), zone), MatchEngine.day(days.end(), zone),
                typeCode, campaignTypes.nameOf(typeCode), details.getOrganisationName());
        if (subject.lastDay().isBefore(today)) {
            warnings.add(warning(WARN_CAMPAIGN_COMPLETED, Map.of(),
                    "The campaign's last day has passed, so it is not compared (rules, step 1)."));
            return new CheckRun(response(requestInfo, setting, new ArrayList<>(), warnings, null), true);
        }

        long windowMs = (setting.windowDays() + 1L) * ClashRuleEngine.DAY_MS;
        int limit = properties.getClash().getMaxCandidates();
        List<StoredCampaign> candidates = campaignRepository.findCandidates(new CampaignRepository.CandidateQuery(
                places.indexKeys(),
                days.start() - windowMs,
                days.end() + windowMs,
                today.atStartOfDay(zone).toInstant().toEpochMilli(),
                CampaignMapper.sourceSystem(details),
                StringUtils.hasText(details.getId()) ? details.getId().trim() : null,
                limit + 1));
        boolean complete = candidates.size() <= limit;
        if (!complete) {
            candidates = candidates.subList(0, limit);
            warnings.add(warning(WARN_TOO_MANY_CAMPAIGNS_COMPARED, Map.of("limit", limit),
                    "More than " + limit + " campaigns share these areas and dates; only the first "
                    + limit + " were compared."));
        }

        List<UUID> ids = candidates.stream().map(StoredCampaign::getId).toList();
        Map<UUID, List<Listed>> listed = campaignRepository.findListedAreas(ids);
        Map<UUID, List<String>> index = campaignRepository.findIndexKeys(ids);
        MatchEngine.Settings settings = new MatchEngine.Settings(setting.windowDays(), setting.flagFromPct(),
                setting.strongFromPct(), setting.placeWeight(), setting.datesWeight(), setting.typeWeight());
        Map<String, List<String>> expandCache = new HashMap<>();

        List<ClashResult> results = new ArrayList<>();
        for (StoredCampaign other : candidates) {
            Places otherPlaces = storedPlaces(other, listed.get(other.getId()), index.get(other.getId()));
            MatchEngine.Place place = placeResolver.between(places, otherPlaces, setting.checkBoundaryType(), expandCache);
            MatchEngine.Side otherSide = side(other, zone, campaignTypes.nameOf(other.getCampaignType()));
            duplicateWarning(subject, otherSide, place, other).ifPresent(warnings::add);
            MatchEngine.Match m = MatchEngine.evaluate(subject, otherSide, place, settings, today);
            if (m != null) {
                results.add(toResult(m, subjectKey, subject, other, otherSide, zone, sharedBoundaryCap));
            }
        }
        results.sort(Comparator.comparing((ClashResult r) -> -r.getMatch().getExactScore())
                .thenComparing(r -> r.getOtherCampaign().getStartDate()));

        List<BusyAreaNotice> busy = busyAreas(details, places, setting, subject, zone);
        return new CheckRun(response(requestInfo, setting, results, warnings, busy), complete);
    }

    /** The places of a saved campaign from what was stored when it was saved. */
    static Places storedPlaces(StoredCampaign c, List<Listed> listed, List<String> indexKeys) {
        List<String> keys = indexKeys == null ? List.of() : indexKeys;
        if (listed != null && !listed.isEmpty()) {
            return new Places(true, c.getCountryKey(), listed, keys, List.of());
        }
        return new Places(false, null, keys.stream().map(k -> new Listed(k, 0)).toList(), keys, List.of());
    }

    static MatchEngine.Side side(StoredCampaign c, ZoneId zone, String typeName) {
        String type = c.getCampaignType() != null ? c.getCampaignType() : CampaignTypeService.key(c.getProjectType());
        return new MatchEngine.Side(c.getName(), MatchEngine.origin(c.getSourceSystem(), c.getTenantId()),
                c.getSeriesId(), SourceKind.of(c.getSourceSystem()),
                Stage.ownerChoice(c.getOwnerStage(), SourceKind.of(c.getSourceSystem())),
                MatchEngine.day(c.getStartDate(), zone), MatchEngine.day(c.getEndDate(), zone), type,
                typeName == null ? type : typeName, c.getOrganisationName());
    }

    /**
     * Rules, step 2: probably the same campaign entered twice (same type, same areas and same dates, or a very
     * similar name in a shared area at overlapping dates). A warning to the person adding it; the overlap is still
     * scored.
     */
    static java.util.Optional<WarningDetail> duplicateWarning(MatchEngine.Side a, MatchEngine.Side b, MatchEngine.Place place,
                                                             StoredCampaign other) {
        if (place.shared() <= 0 || MatchEngine.sameCampaignSeries(a, b)) {
            return java.util.Optional.empty();
        }
        boolean sameDates = a.firstDay().equals(b.firstDay()) && a.lastDay().equals(b.lastDay());
        boolean datesMeet = !a.firstDay().isAfter(b.lastDay()) && !b.firstDay().isAfter(a.lastDay());
        boolean sameType = a.campaignType() != null && a.campaignType().equalsIgnoreCase(b.campaignType());
        boolean sameAreas = place.shared() == place.together();
        boolean similarName = datesMeet && similar(a.name(), b.name());
        if ((sameType && sameAreas && sameDates) || similarName) {
            Map<String, Object> p = new LinkedHashMap<>();
            p.put("otherCampaignId", other.getId().toString());
            p.put("otherCampaignName", other.getName());
            return java.util.Optional.of(warning(WARN_POSSIBLE_DUPLICATE, p, "This may be the same campaign as \""
                    + other.getName() + "\"" + (other.runBy() == null ? "" : " (" + other.runBy() + ")")
                    + (similarName ? ", which has a very similar name" : ", which has the same type, areas and dates")
                    + ". If it is, there is no need to add it again."));
        }
        return java.util.Optional.empty();
    }

    /** Names that differ only in case, spacing and punctuation, or by at most one letter in ten. */
    static boolean similar(String x, String y) {
        if (x == null || y == null) {
            return false;
        }
        String a = x.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", "");
        String b = y.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", "");
        if (a.isEmpty() || b.isEmpty()) {
            return false;
        }
        if (a.equals(b)) {
            return true;
        }
        int longest = Math.max(a.length(), b.length());
        return longest >= 10 && editDistance(a, b) * 10 <= longest;
    }

    private static int editDistance(String a, String b) {
        int[] prev = new int[b.length() + 1];
        int[] cur = new int[b.length() + 1];
        for (int j = 0; j <= b.length(); j++) {
            prev[j] = j;
        }
        for (int i = 1; i <= a.length(); i++) {
            cur[0] = i;
            for (int j = 1; j <= b.length(); j++) {
                int cost = a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1;
                cur[j] = Math.min(Math.min(cur[j - 1] + 1, prev[j] + 1), prev[j - 1] + cost);
            }
            int[] t = prev;
            prev = cur;
            cur = t;
        }
        return prev[b.length()];
    }

    private static ClashResult toResult(MatchEngine.Match m, String subjectKey, MatchEngine.Side subject,
                                        StoredCampaign other, MatchEngine.Side otherSide, ZoneId zone, int cap) {
        List<String> shared = other.getSharedBoundaryCodes().stream().map(ClashService::displayKey).toList();
        List<OverlapWindow> overlaps = m.sharedDays() == 0 ? null : List.of(OverlapWindow.builder()
                .startDate(m.overlapFirst().atStartOfDay(zone).toInstant().toEpochMilli())
                .endDate(m.overlapLast().plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli() - 1)
                .days(m.sharedDays())
                .build());
        String otherKey = other.getId().toString();
        return ClashResult.builder()
                .type(ClashType.valueOf(m.type()))
                .matchScore(m.score())
                .strength(m.strength().name())
                .match(detail(m, subjectKey, subject, otherKey, otherSide))
                .otherCampaign(ClashRuleEngine.toOther(other))
                .sharedBoundaries(shared.stream().limit(cap).toList())
                .sharedBoundaryCount(shared.size())
                .overlaps(overlaps)
                .gapDays(m.sharedDays() == 0 ? m.gapDays() : null)
                .reason(m.suggestion().isEmpty() ? m.headline() : m.suggestion().get(0))
                .reasonCode(m.reasonCode())
                .reasonParams(m.reasonParams())
                .build();
    }

    /** The score's parts, the suggestion and each owner's message, keyed by campaign id ("this" before saving). */
    static MatchDetail detail(MatchEngine.Match m, String keyA, MatchEngine.Side a, String keyB, MatchEngine.Side b) {
        Map<String, String> stages = new LinkedHashMap<>();
        stages.put(keyA, m.stageA().name());
        stages.put(keyB, m.stageB().name());
        Map<String, String> where = new LinkedHashMap<>();
        where.put(keyA, a.source().where);
        where.put(keyB, b.source().where);
        Map<String, MatchDetail.Share> shares = new LinkedHashMap<>();
        shares.put(keyA, share(m.shareA()));
        shares.put(keyB, share(m.shareB()));
        Map<String, List<String>> messages = new LinkedHashMap<>();
        messages.put(keyA, m.messageFor(m.shareA()));
        messages.put(keyB, m.messageFor(m.shareB()));
        String room = switch (m.room()) {
            case CAMPAIGN_A -> keyA;
            case CAMPAIGN_B -> keyB;
            case EITHER -> "EITHER";
            case NEITHER -> "NEITHER";
        };
        List<String> notes = new ArrayList<>();
        for (MatchEngine.Side s : List.of(a, b)) {
            Stage stage = s == a ? m.stageA() : m.stageB();
            if (stage == Stage.PLANNED) {
                notes.add(s.name() + ": dates not final (still being planned).");
            }
            if (stage == Stage.ONGOING) {
                notes.add(s.name() + " is ongoing: its start is never moved.");
            }
            if (s.source() == SourceKind.PAPER) {
                notes.add(s.name() + " is self-reported: it was entered in the calendar, so it cannot be proven real.");
            }
        }
        // rules, step 8: no event breakdown is used, so the flag says so
        notes.add("The whole start-to-end range of each campaign counts as delivery days.");
        if (m.place().rough()) {
            notes.add("Areas were compared at " + m.place().level() + " only, because the area list has nothing finer "
                    + "for one of the campaigns, so the area match is rough.");
        }
        Map<String, String> types = new LinkedHashMap<>();
        types.put(keyA, a.campaignType());
        types.put(keyB, b.campaignType());
        return MatchDetail.builder()
                .sameType(m.sameType())
                .campaignTypes(types)
                .datesMeet(m.datesMeet().name())
                .exactScore(m.exactScore())
                .placePoints(m.placePoints())
                .datesPoints(m.datesPoints())
                .typePoints(m.typePoints())
                .calculation(m.calculation())
                .sharedAreas(m.place().shared())
                .areasTogether(m.place().together())
                .areasOfSmaller(Math.min(m.place().areasA(), m.place().areasB()))
                .areaLevel(m.place().level())
                .roughAreaMatch(m.place().rough())
                .sharedDays(m.sharedDays())
                .daysTogether(m.daysTogether())
                .gapDays(m.gapDays())
                .stages(stages)
                .moreRoomToChange(room)
                .whereToChange(where)
                .shares(shares)
                .messages(messages)
                .suggestion(m.suggestion())
                .notes(notes.isEmpty() ? null : notes)
                .build();
    }

    private static MatchDetail.Share share(MatchEngine.Share s) {
        return MatchDetail.Share.builder().daysOverlapPct(s.daysOverlapPct()).areasSharedPct(s.areasSharedPct()).build();
    }

    /**
     * Busy areas (rules, step 11): the campaign's places at the check level where, in a month it runs, at least
     * busyAreaCampaigns campaigns (this one included) run. A notice only; no score.
     */
    private List<BusyAreaNotice> busyAreas(CampaignDetails details, Places places, ClashSetting setting,
                                           MatchEngine.Side subject, ZoneId zone) {
        List<BusyAreaNotice> out = new ArrayList<>();
        YearMonth month = YearMonth.from(subject.firstDay());
        YearMonth last = YearMonth.from(subject.lastDay());
        Map<String, String> names = null;
        for (int i = 0; i < MAX_BUSY_MONTHS && !month.isAfter(last); i++, month = month.plusMonths(1)) {
            long start = month.atDay(1).atStartOfDay(zone).toInstant().toEpochMilli();
            long end = month.plusMonths(1).atDay(1).atStartOfDay(zone).toInstant().toEpochMilli() - 1;
            List<CampaignRepository.BusyArea> busy = campaignRepository.findBusyAreas(places.indexKeys(), start, end,
                    CampaignMapper.sourceSystem(details), StringUtils.hasText(details.getId()) ? details.getId().trim() : null,
                    setting.busyAreaCampaigns() - 1);
            if (busy.isEmpty()) {
                continue;
            }
            if (names == null) {
                names = areaNames(places.indexKeys());
            }
            for (CampaignRepository.BusyArea b : busy) {
                List<String> campaigns = new ArrayList<>();
                campaigns.add(subject.name() == null ? "This campaign" : subject.name());
                campaigns.addAll(b.campaignNames());
                String name = names.getOrDefault(b.indexKey(), displayKey(b.indexKey()));
                out.add(BusyAreaNotice.builder()
                        .area(displayKey(b.indexKey()))
                        .areaName(name)
                        .month(month.toString())
                        .campaigns(campaigns.size())
                        .campaignNames(campaigns)
                        .message(campaigns.size() + " campaigns are running in " + lastPart(name) + " in "
                                + MONTH.format(month) + ".")
                        .build());
            }
        }
        return out;
    }

    private Map<String, String> areaNames(List<String> keys) {
        Map<String, String> out = new HashMap<>();
        List<String> areaKeys = keys.stream().filter(k -> !k.startsWith(CODE_PREFIX)).toList();
        if (!areaKeys.isEmpty()) {
            areaRepository.findByKeys(areaKeys).forEach(r -> out.put(r.key(), r.displayPath()));
        }
        return out;
    }

    static final String CODE_PREFIX = "code:";

    /** An index key as shown: the area key, or the HCM code without its "code:" prefix. */
    static String displayKey(String key) {
        return key != null && key.startsWith(CODE_PREFIX) ? key.substring(CODE_PREFIX.length()) : key;
    }

    private static String lastPart(String displayPath) {
        int slash = displayPath.lastIndexOf(" / ");
        return slash < 0 ? displayPath : displayPath.substring(slash + 3);
    }

    /** An empty result for a campaign that is not checked (for example a cancelled one). */
    ClashCheckResponse notChecked(RequestInfo requestInfo, ClashSetting setting, String status) {
        return response(requestInfo, setting, new ArrayList<>(), new ArrayList<>(List.of(
                warning(WARN_CAMPAIGN_NOT_CHECKED, Map.of("status", status),
                        "The campaign is " + status + ", so it is not checked and its earlier flags are closed."))), null);
    }

    public static final String WARN_NO_BOUNDARY_AT_CHECK_LEVEL = "NO_BOUNDARY_AT_CHECK_LEVEL";
    public static final String WARN_TOO_MANY_CAMPAIGNS_COMPARED = "TOO_MANY_CAMPAIGNS_COMPARED";
    public static final String WARN_DRAFT_PREVIEW_ONLY = "DRAFT_PREVIEW_ONLY";
    public static final String WARN_CAMPAIGN_NOT_CHECKED = "CAMPAIGN_NOT_CHECKED";
    public static final String WARN_CAMPAIGN_COMPLETED = "CAMPAIGN_COMPLETED";
    /** Notes about places: codes not in the area list, compared by code, only the country known. */
    public static final String WARN_AREA_NOTE = "AREA_NOTE";
    /** An HCM project type that is not in the campaign type list. */
    public static final String WARN_TYPE_NOT_IN_LIST = "TYPE_NOT_IN_LIST";
    /** Rules, step 2: probably the same campaign entered twice. */
    public static final String WARN_POSSIBLE_DUPLICATE = "POSSIBLE_DUPLICATE";

    static WarningDetail warning(String code, Map<String, Object> params, String message) {
        return WarningDetail.builder().code(code).params(params).message(message).build();
    }

    /** Adds a warning to a response, as English text and as code plus values. */
    static void addWarning(ClashCheckResponse check, WarningDetail w) {
        List<String> texts = check.getWarnings() == null ? new ArrayList<>() : new ArrayList<>(check.getWarnings());
        List<WarningDetail> details = check.getWarningDetails() == null
                ? new ArrayList<>() : new ArrayList<>(check.getWarningDetails());
        texts.add(w.getMessage());
        details.add(w);
        check.setWarnings(texts);
        check.setWarningDetails(details);
    }

    private static ClashCheckResponse response(RequestInfo requestInfo, ClashSetting setting, List<ClashResult> results,
                                               List<WarningDetail> warnings, List<BusyAreaNotice> busy) {
        ClashSummary summary = ClashSummary.builder()
                .total(results.size())
                .sameType((int) results.stream().filter(r -> Boolean.TRUE.equals(r.getMatch().getSameType())).count())
                .differentType((int) results.stream().filter(r -> Boolean.FALSE.equals(r.getMatch().getSameType())).count())
                .strong((int) results.stream().filter(r -> "STRONG".equals(r.getStrength())).count())
                .good((int) results.stream().filter(r -> "GOOD".equals(r.getStrength())).count())
                .build();
        return ClashCheckResponse.builder()
                .responseInfo(ResponseInfoFactory.create(requestInfo, true))
                .checkBoundaryType(setting.checkBoundaryType())
                .windowDays(setting.windowDays())
                .flagFromPct(setting.flagFromPct())
                .strongFromPct(setting.strongFromPct())
                .summary(summary)
                .results(results)
                .busyAreaNotices(busy == null || busy.isEmpty() ? null : busy)
                .warnings(warnings.isEmpty() ? null : warnings.stream().map(WarningDetail::getMessage).toList())
                .warningDetails(warnings.isEmpty() ? null : warnings)
                .build();
    }


    private static String trim(String s) {
        return StringUtils.hasText(s) ? s.trim() : null;
    }
}
