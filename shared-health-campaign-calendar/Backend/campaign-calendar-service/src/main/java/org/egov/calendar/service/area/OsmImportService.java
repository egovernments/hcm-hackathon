package org.egov.calendar.service.area;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.domain.ClashSetting;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaMatchRepository;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.egov.calendar.repository.ClashRuleRepository;
import org.egov.calendar.service.ResponseInfoFactory;
import org.egov.calendar.service.audit.Actor;
import org.egov.calendar.service.audit.AuditLog;
import org.egov.calendar.service.match.PlaceResolver;
import org.egov.calendar.web.models.AreaFetchRequest;
import org.egov.calendar.web.models.AreaFetchResult;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Loads a country's area list from OpenStreetMap, once, so partners can pick places and campaigns from HCM and
 * elsewhere are matched to the same places.
 * <ul>
 *   <li>Levels take the country's own names: those of an area list already loaded for it, else the names asked,
 *   else Province and District (HCM's names; in Nigeria the states and the LGAs).</li>
 *   <li>The lowest level is the country's lowest administered boundary. When the country has no check level of its
 *   own and the default (District) is not one of its levels, its check level is set to the lowest level.</li>
 *   <li>Places already in the list are kept; places are never removed.</li>
 * </ul>
 */
@Service
@RequiredArgsConstructor
public class OsmImportService {

    public static final String SOURCE = "OSM";
    public static final String ATTRIBUTION = "Place names © OpenStreetMap contributors, available under the Open Database "
            + "Licence (ODbL), https://www.openstreetmap.org/copyright";
    /** OSM codes are kept as aliases under this hierarchy type: r<relation id>. */
    public static final String OSM_HIERARCHY = "OSM";
    static final List<AreaFetchRequest.Level> DEFAULT_LEVELS = List.of(
            new AreaFetchRequest.Level(4, "Province"), new AreaFetchRequest.Level(6, "District"));

    private final OsmClient osm;
    private final AreaRepository areas;
    private final AreaMatchRepository imports;
    private final ClashRuleRepository rules;
    private final PlaceResolver placeResolver;
    private final AuditLog auditLog;
    private final TransactionTemplate transactions;

    public AreaFetchResult fetch(AreaFetchRequest request) {
        String code = request == null || request.getCountryCode() == null ? "" : request.getCountryCode().trim().toUpperCase(Locale.ROOT);
        if (!code.matches("[A-Z]{2}")) {
            throw new CustomException(ErrorCodes.INVALID_COUNTRY_CODE, "countryCode must be the country's two-letter ISO code, for example NG");
        }
        List<AreaFetchRequest.Level> levels = levels(request.getLevels());
        var earlier = imports.findImportByCode(code, SOURCE);
        if (earlier.isPresent() && !request.isRefresh()) {
            throw new CustomException(ErrorCodes.AREA_LIST_ALREADY_FETCHED, "The area list of " + code + " was fetched from "
                    + "OpenStreetMap before (" + earlier.get().places() + " places). Send refresh: true to fetch it again",
                    HttpStatus.CONFLICT);
        }
        List<OsmClient.OsmPlace> fetched = osm.fetch(code, levels.stream().map(AreaFetchRequest.Level::getAdminLevel).toList());
        OsmClient.OsmPlace root = fetched.stream().filter(p -> p.depth() == 1 && !p.name().isEmpty()).findFirst()
                .orElseThrow(() -> new CustomException(ErrorCodes.INVALID_COUNTRY_CODE, "OpenStreetMap has no country with code " + code,
                        HttpStatus.NOT_FOUND));
        String countryKey = AreaNames.nameKey(root.name());

        // the country's own level names win over the names asked
        Map<Integer, String> existing = areas.countryExists(countryKey) ? areas.levelNames(countryKey) : Map.of();
        Map<Integer, String> names = new HashMap<>();
        names.put(1, existing.getOrDefault(1, "Country"));
        for (int i = 0; i < levels.size(); i++) {
            String own = existing.get(i + 2);
            names.put(i + 2, StringUtils.hasText(own) ? own : levels.get(i).getName().trim());
        }

        Map<Long, OsmClient.OsmPlace> byId = new HashMap<>();
        fetched.forEach(p -> byId.putIfAbsent(p.id(), p));
        Map<String, AreaRow> rows = new LinkedHashMap<>();
        Map<String, String> aliases = new LinkedHashMap<>();
        int merged = 0;
        int skipped = 0;
        for (OsmClient.OsmPlace p : fetched.stream().sorted(Comparator.comparingInt(OsmClient.OsmPlace::depth)).toList()) {
            List<String> path = path(p, byId);
            if (path == null) {
                skipped++;
                continue;
            }
            path = tidy(path, names);
            String key = AreaNames.pathKey(path);
            int level = path.size();
            String parentKey = level == 1 ? null : AreaNames.pathKey(path.subList(0, level - 1));
            if (rows.containsKey(key)) {
                merged++;
            } else {
                rows.put(key, new AreaRow(key, path.get(level - 1), level, names.get(level), parentKey, countryKey,
                        AreaNames.displayPath(path)));
            }
            aliases.putIfAbsent("r" + p.id(), key);
        }
        int deepest = rows.values().stream().mapToInt(AreaRow::level).max().orElse(1);
        String lowest = names.get(deepest);
        List<String> notes = new ArrayList<>();
        String[] checkLevel = new String[1];
        transactions.executeWithoutResult(tx -> {
            long now = System.currentTimeMillis();
            areas.upsertAreas(new ArrayList<>(rows.values()), now);
            areas.upsertAliases(OSM_HIERARCHY, aliases);
            imports.saveImport(new AreaMatchRepository.AreaImport(countryKey, SOURCE, code, levelsText(levels, names),
                    rows.size(), now));
            checkLevel[0] = checkLevel(countryKey, lowest, names, notes);
            Map<String, Object> counts = new LinkedHashMap<>();
            counts.put("source", Map.of("to", "OpenStreetMap"));
            counts.put("areas", Map.of("to", rows.size()));
            counts.put("levels", Map.of("to", levelsText(levels, names)));
            auditLog.record(AuditLog.AREA_LIST, OSM_HIERARCHY + ":" + code, AuditLog.FETCHED, counts, Actor.admin(null), null, countryKey);
        });
        placeResolver.clearCaches();

        List<AreaFetchResult.LevelCount> perLevel = new ArrayList<>();
        for (int l = 1; l <= deepest; l++) {
            int lv = l;
            perLevel.add(AreaFetchResult.LevelCount.builder().level(l).name(names.get(l))
                    .adminLevel(l == 1 ? 2 : levels.get(l - 2).getAdminLevel())
                    .places((int) rows.values().stream().filter(r -> r.level() == lv).count()).build());
        }
        if (deepest < levels.size() + 1) {
            notes.add("OpenStreetMap has no places at admin level " + levels.get(deepest - 1).getAdminLevel() + " for " + root.name());
        }
        return AreaFetchResult.builder()
                .responseInfo(ResponseInfoFactory.create(null, true))
                .country(root.name()).countryCode(code).source("OpenStreetMap").attribution(ATTRIBUTION)
                .levels(perLevel).places(rows.size()).merged(merged).skipped(skipped)
                .checkLevel(checkLevel[0]).notes(notes.isEmpty() ? null : notes)
                .build();
    }

    /**
     * The level overlap checks run at. A country with no check level of its own whose default is not one of its
     * levels (for example "District" when its levels are State and LGA) is set to its lowest level.
     */
    private String checkLevel(String countryKey, String lowest, Map<Integer, String> names, List<String> notes) {
        ClashSetting effective = rules.findSetting(countryKey);
        boolean known = names.values().stream().anyMatch(n -> n.equalsIgnoreCase(effective.checkBoundaryType()));
        if (known) {
            return effective.checkBoundaryType();
        }
        if (rules.findOwnSetting(countryKey).isPresent()) {
            notes.add("This country's check level \"" + effective.checkBoundaryType() + "\" is not one of its levels ("
                    + String.join(", ", names.values()) + "). Change it with /v1/settings/_update");
            return effective.checkBoundaryType();
        }
        rules.saveSetting(new ClashSetting(countryKey, lowest, effective.windowDays(), effective.flagFromPct(),
                effective.strongFromPct(), effective.busyAreaCampaigns(), effective.placeWeight(), effective.datesWeight(),
                effective.typeWeight()));
        notes.add("Overlap checks for this country now run at its lowest level, " + lowest);
        return lowest;
    }

    /**
     * Names as people write them: OpenStreetMap's "Southern Province, Sierra Leone" is "Southern Province", and at a level
     * named District, "Bo District" is "Bo" (as DHIS2 and HCM name it).
     */
    static List<String> tidy(List<String> path, Map<Integer, String> levelNames) {
        List<String> out = new ArrayList<>(path);
        String countrySuffix = ", " + path.get(0).trim().toLowerCase(Locale.ROOT);
        for (int i = 1; i < out.size(); i++) {
            String n = out.get(i).trim();
            if (n.toLowerCase(Locale.ROOT).endsWith(countrySuffix) && n.length() > countrySuffix.length()) {
                n = n.substring(0, n.length() - countrySuffix.length()).trim();
            }
            String levelName = levelNames.getOrDefault(i + 1, "");
            if (levelName.equalsIgnoreCase("District") && n.toLowerCase(Locale.ROOT).endsWith(" district") && n.length() > 9) {
                n = n.substring(0, n.length() - 9).trim();
            }
            out.set(i, n);
        }
        return out;
    }

    /** Names from the country down, or null when a place has no name or its parent is missing. */
    private static List<String> path(OsmClient.OsmPlace p, Map<Long, OsmClient.OsmPlace> byId) {
        List<String> names = new ArrayList<>();
        OsmClient.OsmPlace at = p;
        int guard = 0;
        while (at != null && guard++ < 10) {
            if (at.name().isEmpty() || AreaNames.nameKey(at.name()).isEmpty()) {
                return null;
            }
            names.add(0, at.name());
            if (at.parentId() == null) {
                return at.depth() == 1 ? names : null;
            }
            at = byId.get(at.parentId());
        }
        return null;
    }

    private static List<AreaFetchRequest.Level> levels(List<AreaFetchRequest.Level> given) {
        if (given == null || given.isEmpty()) {
            return DEFAULT_LEVELS;
        }
        if (given.size() > 3) {
            throw new CustomException(ErrorCodes.INVALID_AREA_LEVELS, "At most 3 levels below the country");
        }
        int last = 2;
        for (AreaFetchRequest.Level l : given) {
            if (l == null || l.getAdminLevel() == null || l.getAdminLevel() <= last || l.getAdminLevel() > 11) {
                throw new CustomException(ErrorCodes.INVALID_AREA_LEVELS,
                        "levels: OSM admin levels from 3 to 11, top first, each deeper than the one before");
            }
            if (!StringUtils.hasText(l.getName()) || l.getName().trim().length() > 64) {
                throw new CustomException(ErrorCodes.INVALID_AREA_LEVELS, "levels: each needs a name of at most 64 characters, "
                        + "the country's own word (for example State, LGA)");
            }
            last = l.getAdminLevel();
        }
        return given;
    }

    private static String levelsText(List<AreaFetchRequest.Level> levels, Map<Integer, String> names) {
        List<String> parts = new ArrayList<>();
        for (int i = 0; i < levels.size(); i++) {
            parts.add(levels.get(i).getAdminLevel() + "=" + names.get(i + 2));
        }
        return String.join(",", parts);
    }
}
