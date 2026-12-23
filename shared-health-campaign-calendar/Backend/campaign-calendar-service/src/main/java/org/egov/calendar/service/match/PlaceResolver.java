package org.egov.calendar.service.match;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.egov.calendar.service.area.AreaNames;
import org.egov.calendar.service.area.AreaService;
import org.egov.calendar.web.models.AreaPathInput;
import org.egov.calendar.web.models.BoundaryRef;
import org.egov.calendar.web.models.CampaignDetails;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Works out the places a campaign covers and compares two campaigns' places.
 *
 * <p>A place is its name path from the area list ("nigeria/plateau/bassa"): console campaigns give HCM codes,
 * which are looked up for their hierarchy type; partners give names. When a code is not in any uploaded area
 * list, the campaign is compared by its codes at the check level instead ("code mode"), as before.
 */
@Component
@RequiredArgsConstructor
public class PlaceResolver {

    static final String CODE_PREFIX = "code:";
    /** Lookup key of a campaign whose only area is its country: counted in busy notices, never compared. */
    public static final String COUNTRY_PREFIX = "country:";
    /** What the owner of a country-only campaign sees (rules, step 8). */
    public static final String COUNTRY_ONLY_NOTE = "Add areas to get overlap checks. Only the country is given, so this "
            + "campaign is not compared with others; it still counts in busy-area notices.";

    private final AreaRepository areas;
    private final AreaService areaService;
    private final org.egov.calendar.service.area.AreaMatchService areaMatches;

    /** One listed place: its key and level (level 0 for a code in code mode). */
    public record Listed(String key, int level) {
    }

    /** The places of one campaign. */
    public record Places(boolean areaMode, String countryKey, List<Listed> listed, List<String> indexKeys,
                         List<String> warnings) {

        public boolean countryOnly() {
            return areaMode && !listed.isEmpty() && listed.stream().allMatch(l -> l.level() <= 1);
        }
    }

    /**
     * The places of the campaign being checked or saved. Names in {@code areas} win over codes in boundaries.
     *
     * @param checkLevelName the level compared to find campaigns that may meet, for example District
     */
    public Places resolve(CampaignDetails d, String checkLevelName) {
        if (d.getAreas() != null && !d.getAreas().isEmpty()) {
            Map<String, String> errors = new LinkedHashMap<>();
            List<AreaRow> rows = new ArrayList<>();
            List<String> notes = new ArrayList<>();
            for (int i = 0; i < d.getAreas().size(); i++) {
                AreaPathInput in = d.getAreas().get(i);
                try {
                    rows.add(areaService.resolvePath(in == null ? null : in.getPath()));
                } catch (CustomException e) {
                    // a name written differently ("Jamaare" for Jama'Are) is corrected, with a note
                    var corrected = e.getErrors().containsKey(ErrorCodes.AREA_NOT_FOUND) && in != null
                            ? areaMatches.correctPath(in.getPath(), notes) : java.util.Optional.<AreaRow>empty();
                    if (corrected.isPresent()) {
                        rows.add(corrected.get());
                        continue;
                    }
                    int n = i;
                    e.getErrors().forEach((code, msg) -> errors.putIfAbsent(code, "CampaignDetails.areas[" + n + "]: " + msg));
                }
            }
            if (!errors.isEmpty()) {
                throw new CustomException(errors);
            }
            return fromAreas(rows, checkLevelName, notes);
        }
        List<BoundaryRef> boundaries = d.getBoundaries() == null ? List.of() : d.getBoundaries();
        List<String> codes = boundaries.stream().map(b -> b.getCode().trim()).distinct().toList();
        String hierarchy = hierarchyOf(d.getHierarchyType(), codes);
        Map<String, AreaRow> found = areas.findByCodes(hierarchy, codes);
        List<String> matchNotes = new ArrayList<>();
        if (found.size() < codes.size() && hierarchy != null) {
            // codes not met before: read each as a name and find it in the area list (only this campaign's codes)
            var matched = areaMatches.matchCodes(hierarchy, codes, found);
            if (!matched.places().isEmpty()) {
                found = matched.places();
                matchNotes.addAll(matched.warnings());
            }
        }
        if (!found.isEmpty()) {
            if (matchNotes.isEmpty() && found.size() < codes.size()) {
                matchNotes.add((codes.size() - found.size()) + " boundary code(s) are not in the area list for hierarchy "
                        + d.getHierarchyType() + " and were left out");
            }
            return fromAreas(new ArrayList<>(found.values()), checkLevelName, matchNotes);
        }
        // code mode: no area list for these codes
        List<String> checkCodes = boundaries.stream()
                .filter(b -> b.getType() != null && b.getType().trim().equalsIgnoreCase(checkLevelName.trim()))
                .map(b -> b.getCode().trim()).distinct().toList();
        List<String> warnings = new ArrayList<>();
        if (!codes.isEmpty()) {
            warnings.add("No area list is loaded for hierarchy " + d.getHierarchyType()
                    + ", so places are compared by HCM code. Upload the HCM boundary file to compare by name.");
        }
        return new Places(false, null, checkCodes.stream().map(c -> new Listed(CODE_PREFIX + c, 0)).toList(),
                checkCodes.stream().map(c -> CODE_PREFIX + c).toList(), warnings);
    }

    /** The hierarchy type codes are remembered under: as sent, else the codes' first word (NIGERIA in NIGERIA_NI_...). */
    static String hierarchyOf(String hierarchyType, List<String> codes) {
        if (hierarchyType != null && !hierarchyType.isBlank()) {
            return AreaService.normaliseHierarchy(hierarchyType);
        }
        return codes.isEmpty() ? null : AreaService.normaliseHierarchy(
                org.egov.calendar.service.area.HcmBoundaryCode.parse(codes.get(0)).firstWord());
    }

    /**
     * A saved campaign's listed areas, with any key that is no longer in the area list found again by its names (a
     * new list can move a place: "sierra leone/bo" is now "sierra leone/southern province/bo"). Levels may be skipped
     * when the name is unique, as for any name path. Null when one cannot be found again, so the caller keeps what is
     * saved instead of losing that place.
     */
    public List<Listed> withMissingFoundAgain(List<Listed> listed) {
        List<String> keys = listed.stream().filter(l -> l.level() > 0).map(Listed::key).distinct().toList();
        if (keys.isEmpty()) {
            return listed;
        }
        Set<String> present = new java.util.HashSet<>(areas.findByKeys(keys).stream().map(AreaRow::key).toList());
        if (present.size() == keys.size()) {
            return listed;
        }
        Map<String, Listed> out = new LinkedHashMap<>();
        for (Listed l : listed) {
            if (l.level() <= 0 || present.contains(l.key())) {
                out.putIfAbsent(l.key(), l);
                continue;
            }
            try {
                AreaRow found = areaService.resolvePath(List.of(l.key().split("/")));
                out.putIfAbsent(found.key(), new Listed(found.key(), found.level()));
            } catch (CustomException e) {
                return null;
            }
        }
        return new ArrayList<>(out.values());
    }

    /** The places of a saved campaign: its listed area keys, or its codes in code mode. */
    public Places fromStored(List<Listed> listedAreas, List<String[]> boundaries, String hierarchyType, String checkLevelName) {
        if (!listedAreas.isEmpty()) {
            List<AreaRow> rows = areas.findByKeys(listedAreas.stream().map(Listed::key).toList());
            if (!rows.isEmpty()) {
                return fromAreas(rows, checkLevelName, new ArrayList<>());
            }
        }
        List<String> codes = boundaries.stream().map(b -> b[0]).toList();
        Map<String, AreaRow> found = areas.findByCodes(hierarchyOf(hierarchyType, codes), codes);
        if (!found.isEmpty()) {
            return fromAreas(new ArrayList<>(found.values()), checkLevelName, new ArrayList<>());
        }
        List<String> checkCodes = boundaries.stream().filter(b -> b[1].equalsIgnoreCase(checkLevelName.trim()))
                .map(b -> b[0]).distinct().toList();
        return new Places(false, null, checkCodes.stream().map(c -> new Listed(CODE_PREFIX + c, 0)).toList(),
                checkCodes.stream().map(c -> CODE_PREFIX + c).toList(), new ArrayList<>());
    }

    private Places fromAreas(List<AreaRow> rows, String checkLevelName, List<String> warnings) {
        Set<String> countries = new LinkedHashSet<>();
        rows.forEach(r -> countries.add(r.countryKey()));
        if (countries.size() > 1) {
            throw new CustomException(ErrorCodes.INVALID_BOUNDARIES, "A campaign's areas must all be in one country; got "
                    + String.join(", ", countries));
        }
        String country = countries.iterator().next();
        List<Listed> listed = rows.stream().map(r -> new Listed(r.key(), r.level())).distinct().toList();
        Integer checkLevel = areas.levelOfName(country, checkLevelName);
        int level = checkLevel == null ? 3 : checkLevel;
        List<String> leaves = leaves(listed).stream().map(Listed::key).toList();
        Set<String> index = new LinkedHashSet<>();
        List<String> shallow = new ArrayList<>();
        for (String leaf : leaves) {
            int l = AreaNames.level(leaf);
            if (l >= level) {
                index.add(AreaNames.ancestorAt(leaf, level));
            } else if (l > 1) {
                shallow.add(leaf);
            }
        }
        if (!shallow.isEmpty()) {
            List<String> below = areas.descendantKeysAtLevel(shallow, level);
            index.addAll(below);
            // a place with nothing under it at the check level still counts as itself
            for (String s : shallow) {
                if (below.stream().noneMatch(k -> k.startsWith(s + "/"))) {
                    index.add(s);
                }
            }
        }
        Places p = new Places(true, country, listed, new ArrayList<>(index), warnings);
        if (p.countryOnly()) {
            // no flag (rules, step 8), but it still counts in busy-area notices across the country
            warnings.add(COUNTRY_ONLY_NOTE);
            return new Places(true, country, listed, List.of(COUNTRY_PREFIX + country), warnings);
        }
        return p;
    }

    /** Listed places that have no other listed place under them: the finest places the campaign names. */
    public static List<Listed> leaves(List<Listed> listed) {
        // every place that is a parent of another listed place (one pass, so thousands of villages stay fast)
        Set<String> parents = new java.util.HashSet<>();
        for (Listed l : listed) {
            String p = AreaNames.parentKey(l.key());
            while (p != null) {
                parents.add(p);
                p = AreaNames.parentKey(p);
            }
        }
        List<Listed> out = new ArrayList<>();
        for (Listed l : listed) {
            if (!parents.contains(l.key())) {
                out.add(l);
            }
        }
        return out;
    }

    /**
     * How much area two campaigns share (Score parts 1 and 4): the coarser places are expanded to the finer
     * level using the area list; when the list has nothing finer, both are compared at the deepest level they
     * both have, and the match is marked rough.
     */
    public MatchEngine.Place between(Places a, Places b, String checkLevelName, Map<String, List<String>> expandCache) {
        if (!a.areaMode() || !b.areaMode()) {
            Set<String> sa = new LinkedHashSet<>(a.indexKeys());
            Set<String> sb = new LinkedHashSet<>(b.indexKeys());
            return place(sa, sb, checkLevelName, false);
        }
        List<Listed> la = leaves(a.listed());
        List<Listed> lb = leaves(b.listed());
        int deepA = la.stream().mapToInt(Listed::level).max().orElse(1);
        int deepB = lb.stream().mapToInt(Listed::level).max().orElse(1);
        int finer = Math.max(deepA, deepB);
        Set<String> ea = expand(la, finer, expandCache);
        Set<String> eb = expand(lb, finer, expandCache);
        if (ea != null && eb != null) {
            return place(ea, eb, levelName(finer, a, b), false);
        }
        int common = Math.min(deepA, deepB);
        Set<String> pa = project(la, common, expandCache);
        Set<String> pb = project(lb, common, expandCache);
        return place(pa, pb, levelName(common, a, b), true);
    }

    private MatchEngine.Place place(Set<String> a, Set<String> b, String level, boolean rough) {
        Set<String> union = new LinkedHashSet<>(a);
        union.addAll(b);
        int shared = (int) a.stream().filter(b::contains).count();
        return new MatchEngine.Place(shared, union.size(), a.size(), b.size(), level, rough);
    }

    /** All places at a level under the leaves (a leaf at the level is itself); null if a leaf has nothing below. */
    private Set<String> expand(List<Listed> leaves, int level, Map<String, List<String>> cache) {
        Set<String> out = new LinkedHashSet<>();
        for (Listed l : leaves) {
            if (l.level() >= level) {
                out.add(AreaNames.ancestorAt(l.key(), level));
                continue;
            }
            List<String> below = cache.computeIfAbsent(l.key() + "#" + level,
                    k -> areas.descendantKeysAtLevel(List.of(l.key()), level));
            if (below.isEmpty()) {
                return null;
            }
            out.addAll(below);
        }
        return out;
    }

    /** Places at a level: deeper leaves are taken up to it, shallower ones expanded down when possible. */
    private Set<String> project(List<Listed> leaves, int level, Map<String, List<String>> cache) {
        Set<String> out = new LinkedHashSet<>();
        for (Listed l : leaves) {
            if (l.level() >= level) {
                out.add(AreaNames.ancestorAt(l.key(), level));
            } else {
                List<String> below = cache.computeIfAbsent(l.key() + "#" + level,
                        k -> areas.descendantKeysAtLevel(List.of(l.key()), level));
                if (below.isEmpty()) {
                    out.add(l.key());
                } else {
                    out.addAll(below);
                }
            }
        }
        return out;
    }

    private String levelName(int level, Places a, Places b) {
        String country = a.countryKey() != null ? a.countryKey() : b.countryKey();
        if (country == null) {
            return "level " + level;
        }
        Map<Integer, String> names = levelNamesCache.computeIfAbsent(country, areas::levelNames);
        return names.getOrDefault(level, "level " + level);
    }

    private final Map<String, Map<Integer, String>> levelNamesCache = new java.util.concurrent.ConcurrentHashMap<>();

    /** Forget cached level names (after an area list upload). */
    public void clearCaches() {
        levelNamesCache.clear();
    }

    static <T> List<T> distinct(Collection<T> c) {
        return new ArrayList<>(new LinkedHashSet<>(c));
    }

    static Map<String, List<String>> newCache() {
        return new HashMap<>();
    }
}
