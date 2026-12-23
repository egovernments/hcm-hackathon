package org.egov.calendar.service.area;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaMatchRepository;
import org.egov.calendar.repository.AreaMatchRepository.AreaMatch;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.egov.calendar.service.audit.Actor;
import org.egov.calendar.service.audit.AuditLog;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Puts the places a campaign names on the area list, whoever sends it.
 * <ul>
 *   <li>HCM sends boundary codes. Each is read as a name ({@link HcmBoundaryCode}), placed under its parent (the
 *   campaign's boundary one number shorter) and found under that parent: same name, close spelling, then AI. The code
 *   is then remembered for that place, so the next campaign needs no matching. Only the campaign's own boundaries
 *   are looked at, never HCM's whole tree. A boundary below the area list's lowest level (a ward under an LGA) counts
 *   as the lowest place above it.</li>
 *   <li>Partners send names; a name not found as written is corrected the same way, level by level.</li>
 * </ul>
 * A correction is kept as CORRECTED with a warning on the campaign, so the administrator can check it; a name that
 * cannot be placed waits as NEEDS_MATCHING until the administrator picks its place, which is then remembered.
 */
@Service
@RequiredArgsConstructor
public class AreaMatchService {

    public static final String MATCHED = "MATCHED";
    public static final String CORRECTED = "CORRECTED";
    public static final String CONFIRMED = "CONFIRMED";
    public static final String NEEDS_MATCHING = "NEEDS_MATCHING";
    public static final List<String> STATUSES = List.of(NEEDS_MATCHING, CORRECTED, CONFIRMED, MATCHED);

    private final AreaRepository areas;
    private final AreaMatchRepository matches;
    private final AreaNameMatcher matcher;
    private final AreaMatchRecorder recorder;
    private final AuditLog auditLog;

    /** What the codes mean: the places found, and notes for the campaign's owner. */
    public record CodeResult(Map<String, AreaRow> places, List<String> warnings) {
    }

    /**
     * The places of HCM codes that are not in the area list yet.
     *
     * @param known the codes already known, with their places
     */
    public CodeResult matchCodes(String hierarchyType, List<String> codes, Map<String, AreaRow> known) {
        List<String> warnings = new ArrayList<>();
        Map<String, AreaRow> found = new LinkedHashMap<>(known);
        Map<String, HcmBoundaryCode> parsed = new LinkedHashMap<>();
        Map<String, String> codeAt = new HashMap<>();
        for (String c : codes) {
            HcmBoundaryCode p = HcmBoundaryCode.parse(c);
            parsed.put(c, p);
            codeAt.putIfAbsent(p.numberPath(), c);
        }
        AreaRow country = country(hierarchyType, parsed.values(), known);
        if (country == null) {
            return new CodeResult(Map.of(), warnings);
        }
        List<String> missing = codes.stream().filter(c -> !known.containsKey(c))
                .sorted(Comparator.comparingInt((String c) -> parsed.get(c).level())).toList();
        int below = 0;
        for (String code : missing) {
            HcmBoundaryCode p = parsed.get(code);
            if (p.isCountry()) {
                found.put(code, country);
                continue;
            }
            AreaRow parent;
            if (p.level() == 2) {
                parent = country;
            } else {
                String parentCode = codeAt.get(p.parentNumberPath());
                parent = parentCode == null ? null : found.get(parentCode);
                if (parentCode != null && parent == null) {
                    continue; // its parent could not be placed: that one is already reported
                }
            }
            if (parent != null && !areas.hasChildren(parent.key())) {
                found.put(code, parent); // below the list's lowest level: counts as the place above it
                below++;
                continue;
            }
            if (p.name() == null) {
                warnings.add("HCM boundary " + code + " has no name in its code, so its place is not known");
                continue;
            }
            Optional<AreaMatch> earlier = matches.find(AreaMatchRepository.SOURCE_HCM_CODE, hierarchyType, code);
            boolean waiting = earlier.isPresent() && NEEDS_MATCHING.equals(earlier.get().status());
            Optional<AreaNameMatcher.Match> m = matcher.find(country.key(), parent, parent == null ? p.level() : null,
                    p.name(), !waiting); // a name already waiting for the administrator is not sent to AI again
            long now = System.currentTimeMillis();
            UUID id = earlier.map(AreaMatch::id).orElse(UUID.randomUUID());
            long created = earlier.map(AreaMatch::createdTime).orElse(now);
            if (m.isPresent()) {
                AreaRow place = m.get().area();
                found.put(code, place);
                boolean exact = m.get().method() == AreaNameMatcher.Method.EXACT;
                recorder.record(new AreaMatch(id, country.key(), AreaMatchRepository.SOURCE_HCM_CODE, hierarchyType, code,
                        p.name(), parent == null ? null : parent.key(), place.key(), m.get().method().name(),
                        exact ? MATCHED : CORRECTED, created, now), hierarchyType, code);
                if (!exact) {
                    warnings.add("HCM boundary \"" + p.name() + "\" (" + code + ") was read as " + place.displayPath()
                            + (m.get().method() == AreaNameMatcher.Method.AI ? " by AI" : "") + ". The administrator can change it.");
                }
            } else {
                recorder.record(new AreaMatch(id, country.key(), AreaMatchRepository.SOURCE_HCM_CODE, hierarchyType, code,
                        p.name(), parent == null ? null : parent.key(), null, "NONE", NEEDS_MATCHING, created, now), null, null);
                warnings.add("HCM boundary \"" + p.name() + "\" (" + code + ") is not in the area list"
                        + (parent == null ? "" : " under " + parent.displayPath())
                        + ", so it is left out until the administrator picks its place");
            }
        }
        if (below > 0) {
            warnings.add(below + " HCM boundaries lie below the area list's lowest level and count as the place above them");
        }
        return new CodeResult(found, warnings);
    }

    /** The country of the codes: from places already known, else the codes' first word or the hierarchy type. */
    private AreaRow country(String hierarchyType, java.util.Collection<HcmBoundaryCode> parsed, Map<String, AreaRow> known) {
        List<String> keys = new ArrayList<>();
        known.values().stream().map(AreaRow::countryKey).findFirst().ifPresent(keys::add);
        parsed.stream().map(HcmBoundaryCode::firstWord).map(AreaNames::nameKey).filter(StringUtils::hasText).forEach(keys::add);
        if (hierarchyType != null) {
            keys.add(AreaNames.nameKey(hierarchyType));
        }
        for (String k : keys.stream().distinct().toList()) {
            if (areas.countryExists(k)) {
                return areas.findByKeys(List.of(k)).get(0);
            }
        }
        return null;
    }

    /**
     * A partner's name path not found as written, corrected level by level ("Nigeria / Bauchi / Jamaare" is
     * Jama'Are). A correction found before is used again. Empty when it can't be placed; the path then waits for the
     * administrator.
     */
    public Optional<AreaRow> correctPath(List<String> names, List<String> warnings) {
        List<String> clean = names == null ? List.of() : names.stream().filter(StringUtils::hasText).map(String::trim).toList();
        if (clean.size() < 2) {
            return Optional.empty();
        }
        String countryKey = AreaNames.nameKey(clean.get(0));
        if (!areas.countryExists(countryKey)) {
            return Optional.empty();
        }
        String given = AreaNames.pathKey(clean);
        Optional<AreaMatch> earlier = matches.find(AreaMatchRepository.SOURCE_NAME, "", given);
        if (earlier.isPresent() && earlier.get().areaKey() != null) {
            List<AreaRow> rows = areas.findByKeys(List.of(earlier.get().areaKey()));
            if (!rows.isEmpty()) {
                if (CORRECTED.equals(earlier.get().status())) {
                    warnings.add("\"" + AreaNames.displayPath(clean) + "\" was read as " + rows.get(0).displayPath());
                }
                return Optional.of(rows.get(0));
            }
        }
        boolean waiting = earlier.isPresent() && NEEDS_MATCHING.equals(earlier.get().status());
        AreaRow current = areas.findByKeys(List.of(countryKey)).get(0);
        AreaNameMatcher.Method worst = AreaNameMatcher.Method.EXACT;
        for (int i = 1; i < clean.size(); i++) {
            Optional<AreaNameMatcher.Match> m = matcher.find(countryKey, current, null, clean.get(i), !waiting);
            if (m.isEmpty() && i == clean.size() - 1 && clean.size() == 2) {
                // levels may be left out ("Nigeria / Jamaare"): look in the whole country
                m = matcher.find(countryKey, null, null, clean.get(i), !waiting);
            }
            if (m.isEmpty()) {
                long now = System.currentTimeMillis();
                recorder.record(new AreaMatch(earlier.map(AreaMatch::id).orElse(UUID.randomUUID()), countryKey,
                        AreaMatchRepository.SOURCE_NAME, "", given, clean.get(clean.size() - 1), current.key(), null, "NONE",
                        NEEDS_MATCHING, earlier.map(AreaMatch::createdTime).orElse(now), now), null, null);
                return Optional.empty();
            }
            current = m.get().area();
            if (m.get().method().ordinal() > worst.ordinal()) {
                worst = m.get().method();
            }
        }
        if (worst == AreaNameMatcher.Method.EXACT) {
            return Optional.of(current); // same names with levels left out: nothing to remember
        }
        long now = System.currentTimeMillis();
        recorder.record(new AreaMatch(earlier.map(AreaMatch::id).orElse(UUID.randomUUID()), countryKey,
                AreaMatchRepository.SOURCE_NAME, "", given, clean.get(clean.size() - 1), current.parentKey(), current.key(),
                worst.name(), CORRECTED, earlier.map(AreaMatch::createdTime).orElse(now), now), null, null);
        warnings.add("\"" + AreaNames.displayPath(clean) + "\" was read as " + current.displayPath()
                + (worst == AreaNameMatcher.Method.AI ? " by AI" : "") + ". The administrator can change it.");
        return Optional.of(current);
    }

    /** The names of a country (or all) waiting for the administrator, or with another status. */
    public List<AreaMatch> search(String country, List<String> statuses, int limit, int offset) {
        List<String> wanted = statuses == null || statuses.isEmpty() ? List.of(NEEDS_MATCHING, CORRECTED)
                : statuses.stream().map(s -> s.trim().toUpperCase(java.util.Locale.ROOT)).toList();
        for (String s : wanted) {
            if (!STATUSES.contains(s)) {
                throw new CustomException(ErrorCodes.INVALID_FILTER, "status must be among " + String.join(", ", STATUSES));
            }
        }
        if (limit < 1 || limit > 500 || offset < 0) {
            throw new CustomException(ErrorCodes.INVALID_FILTER, "limit is 1 to 500 and offset 0 or more");
        }
        return matches.search(StringUtils.hasText(country) ? AreaNames.nameKey(country) : null, wanted, limit, offset);
    }

    /**
     * The administrator's decision on a name: the place it means (an area key or a name path from the country down),
     * or accept the correction made. The place is remembered for the name; for an HCM code, campaigns saved again
     * (synced) use it.
     */
    @Transactional
    public AreaMatch decide(UUID id, String areaKey, List<String> areaPath, boolean accept) {
        AreaMatch m = matches.findById(id).orElseThrow(() -> new CustomException(ErrorCodes.NOT_FOUND,
                "No name to match with id " + id, HttpStatus.NOT_FOUND));
        AreaRow place;
        if (accept) {
            if (m.areaKey() == null) {
                throw new CustomException(ErrorCodes.INVALID_AREA_MATCH, "This name has no place yet: give areaKey or areaPath");
            }
            place = areas.findByKeys(List.of(m.areaKey())).stream().findFirst().orElseThrow(() ->
                    new CustomException(ErrorCodes.INVALID_AREA_MATCH, "Its place is no longer in the area list"));
        } else if (StringUtils.hasText(areaKey)) {
            place = areas.findByKeys(List.of(areaKey.trim())).stream().findFirst().orElseThrow(() ->
                    new CustomException(ErrorCodes.INVALID_AREA_MATCH, "No area with key " + areaKey));
        } else if (areaPath != null && !areaPath.isEmpty()) {
            place = resolveExact(areaPath);
        } else {
            throw new CustomException(ErrorCodes.INVALID_AREA_MATCH, "Give areaKey, areaPath or accept: true");
        }
        if (!place.countryKey().equals(m.countryKey())) {
            throw new CustomException(ErrorCodes.INVALID_AREA_MATCH, "The place must be in " + m.countryKey());
        }
        long now = System.currentTimeMillis();
        AreaMatch decided = new AreaMatch(m.id(), m.countryKey(), m.source(), m.hierarchyType(), m.given(), m.givenName(),
                m.parentKey(), place.key(), accept ? m.method() : "ADMIN", CONFIRMED, m.createdTime(), now);
        matches.save(decided);
        if (AreaMatchRepository.SOURCE_HCM_CODE.equals(m.source())) {
            areas.upsertAliases(m.hierarchyType(), Map.of(m.given(), place.key()));
        }
        Map<String, Object> changes = new LinkedHashMap<>();
        changes.put("place", Map.of("from", String.valueOf(m.areaKey()), "to", place.key()));
        changes.put("status", Map.of("from", m.status(), "to", CONFIRMED));
        changes.put("name", Map.of("to", m.givenName()));
        auditLog.record(AuditLog.AREA_MATCH, m.id().toString(), AuditLog.UPDATED, changes, Actor.admin(null), null, m.countryKey());
        return decided;
    }

    private AreaRow resolveExact(List<String> path) {
        List<String> clean = path.stream().filter(StringUtils::hasText).map(String::trim).toList();
        List<AreaRow> rows = areas.findByKeys(List.of(AreaNames.pathKey(clean)));
        if (rows.isEmpty()) {
            throw new CustomException(ErrorCodes.INVALID_AREA_MATCH, "No area \"" + AreaNames.displayPath(clean)
                    + "\": give the full path from the country, as GET /v1/areas shows it");
        }
        return rows.get(0);
    }
}
