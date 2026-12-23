package org.egov.calendar.service.connector;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.CampaignRepository;
import org.egov.calendar.repository.CampaignTypeRepository.CampaignTypeRow;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.CampaignService;
import org.egov.calendar.service.CampaignTypeService;
import org.egov.calendar.service.ClashService;
import org.egov.calendar.service.ResponseInfoFactory;
import org.egov.calendar.service.area.AreaNames;
import org.egov.calendar.validator.CampaignValidator;
import org.egov.calendar.web.models.AreaPathInput;
import org.egov.calendar.web.models.BoundaryRef;
import org.egov.calendar.web.models.CampaignCalendarResponse;
import org.egov.calendar.web.models.CampaignDetails;
import org.egov.calendar.web.models.ConnectorRequest;
import org.egov.calendar.web.models.ConnectorResult;
import org.egov.calendar.web.models.ConnectorResult.Action;
import org.egov.calendar.web.models.ConnectorResult.Candidate;
import org.egov.calendar.web.models.ErrorDetail;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Adds campaigns from a partner's own platform. Today only DHIS2: each program the partner can see becomes a
 * candidate campaign, with its places rolled up to districts and its dates from its first and last event. _find
 * checks the candidates against the calendar and saves nothing; _publish adds the ones the partner picked, through
 * the same checks as any campaign added by a partner. The partner's sign-in to the platform is used for this
 * request only: it is never stored, logged or sent anywhere else.
 */
@Service
@RequiredArgsConstructor
public class ConnectorService {

    public static final String DHIS2 = "DHIS2";
    public static final String SOURCE_SYSTEM = DHIS2;
    static final String ID_PREFIX = "DHIS2-";
    static final int MAX_CREDENTIAL = 512;
    /** DHIS2 ids are 11 letters and digits; a little room for other systems' ids. */
    private static final Pattern PROGRAM_ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");

    /** The platforms partners may name, and whether the calendar connects to them yet. */
    public static final Map<String, Boolean> PLATFORMS = Map.of(DHIS2, true, "COMMCARE", false, "REVEAL", false);

    /** Words in a program's name that point to a disease group, when no campaign type is named. */
    private static final Map<String, String> DISEASE_WORDS = Map.ofEntries(
            Map.entry("MALARIA", "MALARIA"), Map.entry("PALUDISME", "MALARIA"), Map.entry("MAL", "MALARIA"),
            Map.entry("POLIO", "POLIO"), Map.entry("OPV", "POLIO"), Map.entry("NOPV2", "POLIO"),
            Map.entry("MEASLES", "MEASLES_RUBELLA"), Map.entry("RUBELLA", "MEASLES_RUBELLA"),
            Map.entry("VITAMIN", "VITAMIN_A"), Map.entry("VAS", "VITAMIN_A"),
            Map.entry("NTD", "NTD"), Map.entry("NTDS", "NTD"), Map.entry("TRACHOMA", "NTD"),
            Map.entry("ONCHOCERCIASIS", "NTD"), Map.entry("SCHISTOSOMIASIS", "NTD"), Map.entry("FILARIASIS", "NTD"),
            Map.entry("DEWORMING", "NTD"));

    private final Dhis2Client dhis2;
    private final CampaignService campaignService;
    private final ClashService clashService;
    private final CampaignTypeService campaignTypes;
    private final CampaignValidator validator;
    private final CampaignRepository campaigns;
    private final AreaRepository areas;
    private final CalendarProperties properties;

    /**
     * @param platform as written in the address (dhis2, commcare, ...)
     * @param dryRun   true for _find: check only
     * @param user     the signed-in partner
     */
    public ConnectorResult run(String platform, ConnectorRequest request, boolean dryRun, User user) {
        CalendarProperties.Connectors settings = properties.getConnectors();
        if (!settings.isEnabled()) {
            throw new CustomException(ErrorCodes.CONNECTOR_DISABLED, "Connecting other platforms is turned off here",
                    HttpStatus.NOT_FOUND);
        }
        String name = platform == null ? "" : platform.trim().toUpperCase(Locale.ROOT);
        if (!Boolean.TRUE.equals(PLATFORMS.get(name))) {
            throw new CustomException(ErrorCodes.PLATFORM_NOT_SUPPORTED, PLATFORMS.containsKey(name)
                    ? name + " is not supported yet. Add its campaigns with a file (/v1/campaign/_import) or by hand"
                    : "Unknown platform. Supported: DHIS2");
        }
        if (request == null || request.getConnection() == null) {
            throw new CustomException(ErrorCodes.INVALID_CONNECTION, "Connection {url, username, password} is required");
        }
        ConnectorRequest.Connection c = request.getConnection();
        URI base = ConnectorAddress.check(c.getUrl(), settings);
        String auth = authorization(c);
        Map<String, ConnectorRequest.Program> picked = picked(request.getPrograms(), dryRun, settings.getMaxPrograms());
        ZoneId zone = ZoneId.of(properties.getTimezone());
        LocalDate from = day(request.getFromDate(), zone);
        LocalDate to = day(request.getToDate(), zone);
        if (from != null && to != null && to.isBefore(from)) {
            throw new CustomException(ErrorCodes.INVALID_DATES, "toDate is before fromDate");
        }

        Dhis2Client.Server server = dhis2.signIn(base, auth);
        List<Dhis2Client.Program> programs = new ArrayList<>(dhis2.programs(base, auth, picked.isEmpty() ? null : picked.keySet()));
        programs.sort(Comparator.comparing(p -> Objects.toString(p.name(), "")));
        if (programs.size() > settings.getMaxPrograms()) {
            programs = programs.subList(0, settings.getMaxPrograms());
        }
        int level = Math.max(1, settings.getDhis2AreaLevel());
        Map<String, Dhis2Client.OrgUnit> units = dhis2.orgUnitsUpTo(base, auth, level);

        List<Candidate> results = new ArrayList<>();
        List<CampaignService.Unsaved> earlier = new ArrayList<>();
        Set<String> found = new HashSet<>();
        for (Dhis2Client.Program p : programs) {
            found.add(p.id());
            results.add(candidate(base, auth, p, picked.get(p.id()), units, level, from, to, request, dryRun, user, earlier, zone));
        }
        for (String id : picked.keySet()) {
            if (!found.contains(id)) {
                results.add(Candidate.builder().programId(id).action(Action.FAILED).errors(List.of(error(
                        ErrorCodes.INVALID_PROGRAMS, "This DHIS2 user cannot see a program with id " + id))).build());
            }
        }
        return ConnectorResult.builder()
                .responseInfo(ResponseInfoFactory.create(request.getRequestInfo(), true))
                .platform(DHIS2)
                .server(ConnectorResult.Server.builder().url(base.toString()).name(server.name()).version(server.version()).build())
                .dryRun(dryRun)
                .programs(results.size())
                .added(count(results, Action.ADDED))
                .alreadyInCalendar(count(results, Action.ALREADY_IN_CALENDAR))
                .needsChoice(count(results, Action.NEEDS_TYPE) + count(results, Action.NEEDS_DATES))
                .failed(count(results, Action.FAILED))
                .results(results)
                .build();
    }

    private Candidate candidate(URI base, String auth, Dhis2Client.Program p, ConnectorRequest.Program choice,
                                Map<String, Dhis2Client.OrgUnit> units, int level, LocalDate from, LocalDate to,
                                ConnectorRequest request, boolean dryRun, User user,
                                List<CampaignService.Unsaved> earlier, ZoneId zone) {
        String campaignName = choice != null && StringUtils.hasText(choice.getCampaignName())
                ? choice.getCampaignName().trim() : p.name();
        Candidate.CandidateBuilder b = Candidate.builder()
                .programId(p.id())
                .programName(p.name())
                .campaignName(campaignName)
                .programType("WITH_REGISTRATION".equals(p.programType()) ? "TRACKER" : "EVENT");
        List<String> notes = new ArrayList<>();

        // places: every org unit rolled up to the area level, as names from the country down
        Map<String, List<String>> places = new TreeMap<>();
        for (Dhis2Client.OrgUnitRef o : p.orgUnits()) {
            List<String> ids = pathIds(o.path());
            if (ids.isEmpty()) {
                continue;
            }
            List<String> top = ids.subList(0, Math.min(level, ids.size()));
            List<String> names = top.stream().map(id -> units.get(id) == null ? null : units.get(id).name()).toList();
            if (names.stream().noneMatch(Objects::isNull)) {
                places.put(top.get(top.size() - 1), names);
            }
        }
        List<List<String>> areaNames = places.values().stream().distinct()
                .sorted(Comparator.comparing(n -> String.join("/", n))).toList();
        b.areas(areaNames);
        if (areaNames.isEmpty()) {
            return b.action(Action.FAILED).errors(List.of(error(ErrorCodes.INVALID_BOUNDARIES,
                    "This program has no places (organisation units) in DHIS2"))).build();
        }

        // dates: the partner's, else the first and last event between fromDate and toDate
        Long start = null;
        Long end = null;
        if (choice != null && choice.getStartDate() != null && choice.getEndDate() != null) {
            start = day(choice.getStartDate(), zone).atStartOfDay(zone).toInstant().toEpochMilli();
            end = day(choice.getEndDate(), zone).plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli() - 1;
        } else {
            java.util.Optional<Dhis2Client.EventDays> days;
            try {
                days = dhis2.eventDays(base, auth, p.id(), from, to);
            } catch (CustomException e) {
                if (!e.getErrors().containsKey(ErrorCodes.CONNECTOR_NO_ACCESS)) {
                    throw e;
                }
                // DHIS2 lists the program but does not let this user read its events: skip it, keep the others
                return b.action(Action.FAILED).errors(List.of(error(ErrorCodes.CONNECTOR_NO_ACCESS,
                        "This DHIS2 user may not read this program's events, so its dates are not known"))).build();
            }
            if (days.isPresent()) {
                start = days.get().first().atStartOfDay(zone).toInstant().toEpochMilli();
                end = days.get().last().plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli() - 1;
                notes.add("Dates are this program's first and last event in DHIS2" + (from != null || to != null
                        ? " between the dates asked" : "") + ". Change them before publishing if the campaign ran differently.");
            }
        }
        b.startDate(start).endDate(end);

        // type: the partner's, else the one the name says, else the partner picks
        String typeCode = null;
        String disease = null;
        if (choice != null && StringUtils.hasText(choice.getCampaignType())) {
            CampaignTypeService.Resolved t = campaignTypes.find(choice.getCampaignType());
            if (t == null) {
                return b.notes(notes.isEmpty() ? null : notes).action(Action.FAILED).errors(List.of(error(
                        ErrorCodes.INVALID_CAMPAIGN_TYPE, "'" + choice.getCampaignType()
                                + "' is not a campaign type. Pick one from GET /v1/campaign-types"))).build();
            }
            typeCode = t.code();
        } else {
            Suggestion s = suggest(p.name());
            typeCode = s.type();
            disease = s.disease();
            if (typeCode == null) {
                b.typeChoices(s.choices());
            }
        }
        b.campaignType(typeCode).disease(typeCode != null ? campaignTypes.diseaseOf(typeCode) : disease);

        String country = areaNames.get(0).get(0);
        boolean listed = areas.countryExists(AreaNames.nameKey(country));
        if (!listed) {
            notes.add(country + " has no area list in the calendar, so these places are compared by their DHIS2 ids, "
                    + "only with other DHIS2 campaigns. An administrator can load the area list.");
        }
        b.notes(notes.isEmpty() ? null : notes);
        if (start == null) {
            return b.action(Action.NEEDS_DATES).errors(List.of(error(ErrorCodes.NO_EVENTS,
                    "No events of this program in DHIS2" + (from != null || to != null ? " between the dates asked" : "")
                            + ". Give the campaign's startDate and endDate"))).build();
        }
        if (typeCode == null) {
            return b.action(Action.NEEDS_TYPE).build();
        }

        CampaignDetails details = CampaignDetails.builder()
                .id(ID_PREFIX + UUID.nameUUIDFromBytes(String.join("\n", base.toString().toLowerCase(Locale.ROOT), p.id(),
                        String.valueOf(from), String.valueOf(to),
                        String.valueOf(user == null ? null : user.id())).getBytes(StandardCharsets.UTF_8)))
                .campaignName(campaignName)
                .projectType(typeCode)
                .startDate(start)
                .endDate(end)
                .sourceSystem(SOURCE_SYSTEM)
                .build();
        if (listed) {
            details.setAreas(areaNames.stream().map(n -> AreaPathInput.builder().path(n).build()).toList());
        } else {
            String checkLevel = properties.getClash().getDefaultCheckBoundaryType();
            details.setBoundaries(places.keySet().stream().map(id -> BoundaryRef.builder().code(id).type(checkLevel).build()).toList());
        }
        b.externalId(details.getId());
        return check(b, details, dryRun, user, earlier);
    }

    /** The same checks and the same save as a campaign added from a file. */
    private Candidate check(Candidate.CandidateBuilder b, CampaignDetails details, boolean dryRun, User user,
                            List<CampaignService.Unsaved> earlier) {
        try {
            validator.validateForUpsert(details, false);
            StoredCampaign same = campaigns.findIdBySource(SOURCE_SYSTEM, details.getId()).map(campaigns::findById).orElse(null);
            if (same != null) {
                return b.action(Action.ALREADY_IN_CALENDAR).campaignId(same.getId().toString()).build();
            }
            if (dryRun) {
                CampaignService.Unsaved c = campaignService.prepare(details, user);
                if (campaignService.isInCalendar(c) || earlier.stream().anyMatch(c::sameAs)) {
                    return b.action(Action.ALREADY_IN_CALENDAR).build();
                }
                earlier.add(c);
                return b.action(Action.WOULD_ADD).flags(clashService.check(null, details, false).getResults().size()).build();
            }
            CampaignCalendarResponse saved = campaignService.addToCalendar(null, details, user);
            return b.action(Action.ADDED).campaignId(saved.getCampaign().getId())
                    .flags(saved.getClashCheck().getResults().size()).build();
        } catch (CustomException ex) {
            if (ex.getErrors().containsKey(ErrorCodes.CAMPAIGN_ALREADY_IN_CALENDAR)) {
                return b.action(Action.ALREADY_IN_CALENDAR).build();
            }
            return b.action(Action.FAILED).errors(ex.getErrors().entrySet().stream()
                    .map(e -> error(e.getKey(), e.getValue())).toList()).build();
        }
    }

    record Suggestion(String type, String disease, List<String> choices) {
    }

    /**
     * The campaign type a program's name says: a listed type's name or other name in it ("SMC round 2"), else its
     * disease group ("Malaria testing" points to MALARIA, whose types the partner picks from; a group with one type
     * gives that type). Nothing said: every type is a choice.
     */
    Suggestion suggest(String programName) {
        String[] words = CampaignTypeService.key(programName).split("_");
        Set<String> types = new LinkedHashSet<>();
        for (int n = Math.min(4, words.length); n >= 1; n--) {
            for (int i = 0; i + n <= words.length; i++) {
                String phrase = String.join("_", java.util.Arrays.asList(words).subList(i, i + n));
                if (phrase.length() < 2) {
                    continue;
                }
                CampaignTypeService.Resolved t = campaignTypes.find(phrase);
                if (t != null) {
                    types.add(t.code());
                }
            }
        }
        if (types.size() == 1) {
            String t = types.iterator().next();
            return new Suggestion(t, campaignTypes.diseaseOf(t), null);
        }
        List<CampaignTypeRow> all = campaignTypes.all();
        if (types.size() > 1) {
            return new Suggestion(null, null, new ArrayList<>(types));
        }
        Set<String> diseases = new LinkedHashSet<>();
        for (String w : words) {
            if (DISEASE_WORDS.containsKey(w)) {
                diseases.add(DISEASE_WORDS.get(w));
            }
        }
        if (diseases.size() == 1) {
            String d = diseases.iterator().next();
            List<String> inGroup = all.stream().filter(t -> d.equals(t.disease())).map(CampaignTypeRow::code).toList();
            if (inGroup.size() == 1) {
                return new Suggestion(inGroup.get(0), d, null);
            }
            if (!inGroup.isEmpty()) {
                return new Suggestion(null, d, inGroup);
            }
        }
        return new Suggestion(null, null, all.stream().map(CampaignTypeRow::code).toList());
    }

    /** The programs asked for, by id. Publishing needs at least one. */
    private static Map<String, ConnectorRequest.Program> picked(List<ConnectorRequest.Program> programs, boolean dryRun, int max) {
        Map<String, ConnectorRequest.Program> picked = new LinkedHashMap<>();
        if (programs == null || programs.isEmpty()) {
            if (!dryRun) {
                throw new CustomException(ErrorCodes.INVALID_PROGRAMS, "programs is required: the programs to publish, "
                        + "each {id, campaignType?, campaignName?, startDate?, endDate?} from _find");
            }
            return picked;
        }
        if (programs.size() > max) {
            throw new CustomException(ErrorCodes.INVALID_PROGRAMS, "At most " + max + " programs at a time");
        }
        for (int i = 0; i < programs.size(); i++) {
            ConnectorRequest.Program p = programs.get(i);
            String id = p == null || p.getId() == null ? "" : p.getId().trim();
            if (!PROGRAM_ID.matcher(id).matches()) {
                throw new CustomException(ErrorCodes.INVALID_PROGRAMS, "programs[" + i + "].id must be a DHIS2 program id");
            }
            if (p.getCampaignName() != null && p.getCampaignName().trim().length() > 256) {
                throw new CustomException(ErrorCodes.INVALID_PROGRAMS, "programs[" + i + "].campaignName is longer than 256");
            }
            if ((p.getStartDate() == null) != (p.getEndDate() == null)
                    || (p.getStartDate() != null && p.getEndDate() < p.getStartDate())) {
                throw new CustomException(ErrorCodes.INVALID_DATES, "programs[" + i
                        + "]: give both startDate and endDate, the end not before the start");
            }
            if (picked.put(id, p) != null) {
                throw new CustomException(ErrorCodes.INVALID_PROGRAMS, "Program " + id + " is given twice");
            }
        }
        return picked;
    }

    private static String authorization(ConnectorRequest.Connection c) {
        if (StringUtils.hasText(c.getToken())) {
            if (c.getToken().trim().length() > MAX_CREDENTIAL) {
                throw new CustomException(ErrorCodes.INVALID_CONNECTION, "Connection.token is too long");
            }
            return Dhis2Client.authorization(null, null, c.getToken());
        }
        if (!StringUtils.hasText(c.getUsername()) || !StringUtils.hasText(c.getPassword())) {
            throw new CustomException(ErrorCodes.INVALID_CONNECTION,
                    "Give Connection.username and Connection.password, or Connection.token");
        }
        if (c.getUsername().length() > MAX_CREDENTIAL || c.getPassword().length() > MAX_CREDENTIAL
                || c.getUsername().contains(":")) {
            throw new CustomException(ErrorCodes.INVALID_CONNECTION, "Connection.username or password is not valid");
        }
        return Dhis2Client.authorization(c.getUsername().trim(), c.getPassword(), null);
    }

    /** "/a/b/c" gives [a, b, c]. */
    static List<String> pathIds(String path) {
        if (path == null) {
            return List.of();
        }
        return java.util.Arrays.stream(path.split("/")).filter(StringUtils::hasText).toList();
    }

    private static LocalDate day(Long epochMillis, ZoneId zone) {
        return epochMillis == null ? null : Instant.ofEpochMilli(epochMillis).atZone(zone).toLocalDate();
    }

    private static ErrorDetail error(String code, String message) {
        return ErrorDetail.builder().code(code).message(message).build();
    }

    private static int count(List<Candidate> results, Action action) {
        return (int) results.stream().filter(r -> r.getAction() == action).count();
    }
}
