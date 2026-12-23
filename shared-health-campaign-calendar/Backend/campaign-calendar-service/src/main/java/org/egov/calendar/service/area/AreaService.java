package org.egov.calendar.service.area;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.egov.calendar.service.ResponseInfoFactory;
import org.egov.calendar.web.models.AreaInfo;
import org.egov.calendar.web.models.AreaUploadResult;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * The area list. A place is its name path (Nigeria / Plateau / Bassa). HCM codes, which differ by cluster and
 * hierarchy type, are aliases; partners use names. Both lead to the same place.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AreaService {

    private final AreaRepository repository;
    private final org.egov.calendar.service.audit.AuditLog auditLog;
    private final ShownCountries shownCountries;

    /** Loads an HCM boundary export for one hierarchy type. Uploading again updates; nothing is duplicated. */
    @Transactional
    public AreaUploadResult upload(Path file, String fileName, String hierarchyType) {
        if (!StringUtils.hasText(hierarchyType) || hierarchyType.trim().length() > 128) {
            throw new CustomException(ErrorCodes.INVALID_HIERARCHY_TYPE, "hierarchyType is required (for example NIGERIA or ADMIN)");
        }
        String hierarchy = normaliseHierarchy(hierarchyType);
        BoundaryFileReader.Table table = BoundaryFileReader.read(file, fileName);
        long now = System.currentTimeMillis();

        Map<String, AreaRow> areas = new LinkedHashMap<>();
        Map<String, String> codes = new LinkedHashMap<>();
        Map<String, String> firstCodeOfArea = new HashMap<>();
        Set<String> merged = new LinkedHashSet<>();
        int skipped = 0;
        for (BoundaryFileReader.Row row : table.rows()) {
            int deepest = -1;
            for (int i = 0; i < row.names().size(); i++) {
                if (!row.names().get(i).isEmpty()) {
                    deepest = i;
                }
            }
            List<String> names = row.names().subList(0, deepest + 1);
            if (names.stream().anyMatch(String::isEmpty) || names.stream().anyMatch(n -> AreaNames.nameKey(n).isEmpty())) {
                skipped++;
                continue;
            }
            // the place and all places above it
            for (int lvl = 1; lvl <= names.size(); lvl++) {
                List<String> part = names.subList(0, lvl);
                String key = AreaNames.pathKey(part);
                if (!areas.containsKey(key) || lvl == names.size()) {
                    areas.put(key, new AreaRow(key, part.get(lvl - 1).trim(), lvl, table.levelNames().get(lvl - 1),
                            lvl == 1 ? null : AreaNames.pathKey(part.subList(0, lvl - 1)),
                            AreaNames.nameKey(part.get(0)), AreaNames.displayPath(part)));
                }
            }
            String key = AreaNames.pathKey(names);
            if (row.code().isEmpty()) {
                skipped++;
                continue;
            }
            String earlier = firstCodeOfArea.putIfAbsent(key, row.code());
            if (earlier != null && !earlier.equals(row.code())) {
                merged.add(AreaNames.displayPath(names));
            }
            codes.put(row.code(), key);
        }
        List<AreaRow> list = new ArrayList<>(areas.values());
        list.sort((a, b) -> Integer.compare(a.level(), b.level()));
        repository.upsertAreas(list, now);
        repository.upsertAliases(hierarchy, codes);
        List<String> countries = list.stream().filter(a -> a.level() == 1).map(AreaRow::name).distinct().toList();
        log.info("Area list {}: {} places, {} codes, {} skipped rows", hierarchy, list.size(), codes.size(), skipped);
        // the audit log keeps the counts only; the country when the file holds one country
        Map<String, Object> counts = new LinkedHashMap<>();
        counts.put("rows", Map.of("to", table.rows().size()));
        counts.put("areas", Map.of("to", list.size()));
        counts.put("codes", Map.of("to", codes.size()));
        counts.put("skippedRows", Map.of("to", skipped));
        List<String> countryKeys = list.stream().filter(a -> a.level() == 1).map(AreaRow::countryKey).distinct().toList();
        auditLog.record(org.egov.calendar.service.audit.AuditLog.AREA_LIST, hierarchy,
                org.egov.calendar.service.audit.AuditLog.UPLOADED, counts, org.egov.calendar.service.audit.Actor.admin(null),
                null, countryKeys.size() == 1 ? countryKeys.get(0) : null);
        return AreaUploadResult.builder()
                .responseInfo(ResponseInfoFactory.create(null, true))
                .hierarchyType(hierarchy)
                .countries(countries)
                .levels(table.levelNames())
                .rows(table.rows().size())
                .areas(list.size())
                .codes(codes.size())
                .skippedRows(skipped)
                .sameNameUnderSameParent(merged.isEmpty() ? null : new ArrayList<>(merged))
                .build();
    }

    public static String normaliseHierarchy(String hierarchyType) {
        return hierarchyType == null ? null : hierarchyType.trim().toUpperCase(Locale.ROOT);
    }

    /** The countries shown (calendar.countries), or the places right under a place. */
    public List<AreaInfo> children(String parentKey) {
        // no parent: the countries the calendar shows (calendar.countries), or all when that is empty
        List<AreaRow> rows = StringUtils.hasText(parentKey) ? repository.children(key(parentKey))
                : repository.countries().stream().filter(c -> shownCountries.shows(c.key())).toList();
        return rows.stream().map(AreaService::toInfo).toList();
    }

    public List<AreaInfo> search(String country, String text) {
        String countryKey = requireCountry(country);
        String q = AreaNames.nameKey(text);
        if (q.length() < 2) {
            return List.of();
        }
        return repository.searchByName(countryKey, q, 50).stream().map(AreaService::toInfo).toList();
    }

    /**
     * The place a list of names means. The first name is the country, the last is the place itself; names in
     * between must be its parents, in order, but levels may be skipped when the place's name is unique.
     */
    public AreaRow resolvePath(List<String> names) {
        List<String> clean = names == null ? List.of() : names.stream().filter(StringUtils::hasText).toList();
        if (clean.isEmpty()) {
            throw new CustomException(ErrorCodes.AREA_NOT_FOUND, "An area needs at least its country name");
        }
        String countryKey = AreaNames.nameKey(clean.get(0));
        if (!repository.countryExists(countryKey)) {
            throw new CustomException(ErrorCodes.AREA_LIST_MISSING, "No area list is loaded for the country \""
                    + clean.get(0).trim() + "\"");
        }
        if (clean.size() == 1) {
            return repository.findByKeys(List.of(countryKey)).get(0);
        }
        String last = AreaNames.nameKey(clean.get(clean.size() - 1));
        List<String> between = clean.subList(1, clean.size() - 1).stream().map(AreaNames::nameKey).toList();
        List<AreaRow> matches = repository.findByName(countryKey, last).stream()
                .filter(a -> hasAncestorsInOrder(a.key(), between)).toList();
        if (matches.size() == 1) {
            return matches.get(0);
        }
        // A full path, with no level skipped, wins: "India / Chandigarh" is the state, not the district of the same
        // name under it ("India / Chandigarh / Chandigarh"). Country is level 1, so a full path has one name a level.
        List<AreaRow> fullPath = matches.stream().filter(a -> a.level() == clean.size()).toList();
        if (fullPath.size() == 1) {
            return fullPath.get(0);
        }
        String given = AreaNames.displayPath(clean);
        if (matches.isEmpty()) {
            List<String> close = repository.searchByName(countryKey, last.length() > 3 ? last.substring(0, 3) : last, 5)
                    .stream().map(AreaRow::displayPath).toList();
            throw new CustomException(ErrorCodes.AREA_NOT_FOUND, "No area \"" + given + "\" in the area list"
                    + (close.isEmpty() ? "" : ". Did you mean: " + String.join("; ", close) + "?"));
        }
        throw new CustomException(ErrorCodes.AREA_AMBIGUOUS, "\"" + given + "\" matches more than one area: "
                + String.join("; ", matches.stream().map(AreaRow::displayPath).toList())
                + ". Add the level above it (for example the province).", HttpStatus.BAD_REQUEST);
    }

    /** Whether the names appear among the area's parents, top level first (levels may be skipped). */
    static boolean hasAncestorsInOrder(String areaKey, List<String> names) {
        String[] parts = areaKey.split("/", -1);
        int p = 1;
        for (String n : names) {
            while (p < parts.length - 1 && !parts[p].equals(n)) {
                p++;
            }
            if (p >= parts.length - 1) {
                return false;
            }
            p++;
        }
        return true;
    }

    public List<AreaRow> allOfCountry(String country) {
        return repository.allOfCountry(requireCountry(country));
    }

    public Map<Integer, String> levelNames(String country) {
        return repository.levelNames(requireCountry(country));
    }

    private String requireCountry(String country) {
        if (!StringUtils.hasText(country)) {
            throw new CustomException(ErrorCodes.INVALID_COUNTRY, "country is required");
        }
        String key = AreaNames.nameKey(country);
        if (!repository.countryExists(key)) {
            throw new CustomException(ErrorCodes.AREA_LIST_MISSING, "No area list is loaded for the country \"" + country + "\"",
                    HttpStatus.NOT_FOUND);
        }
        return key;
    }

    /** An area key as given, normalised part by part (so "Nigeria/Plateau" works too). */
    public static String key(String given) {
        List<String> parts = List.of(given.split("/", -1));
        return AreaNames.pathKey(parts);
    }

    public static AreaInfo toInfo(AreaRow a) {
        return AreaInfo.builder().key(a.key()).name(a.name()).level(a.level()).levelName(a.levelName())
                .path(a.displayPath()).build();
    }
}
