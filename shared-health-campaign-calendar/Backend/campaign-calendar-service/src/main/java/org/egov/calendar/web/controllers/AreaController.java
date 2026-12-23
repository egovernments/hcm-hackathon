package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.AdminKeyGuard;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.egov.calendar.service.ResponseInfoFactory;
import org.egov.calendar.service.area.AreaService;
import org.egov.calendar.web.models.AreaListResponse;
import org.egov.calendar.web.models.AreaPathInput;
import org.egov.calendar.web.models.AreaResolveRequest;
import org.egov.calendar.web.models.AreaResolveResult;
import org.egov.calendar.web.models.AreaUploadResult;
import org.egov.calendar.web.models.ErrorDetail;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * The area list: places by name, the same for every cluster and hierarchy. Uploading needs the admin key;
 * everything else is open.
 */
@RestController
@RequestMapping("/v1/areas")
@RequiredArgsConstructor
public class AreaController {

    private final AreaService areaService;
    private final AdminKeyGuard adminKeyGuard;
    private final org.egov.calendar.service.area.OsmImportService osmImport;
    private final org.egov.calendar.service.area.AreaMatchService areaMatches;

    /**
     * Fetch a country's area list from OpenStreetMap, once: {"countryCode": "NG", "levels"?, "refresh"?}. Partners pick
     * places from it, and campaigns from HCM and elsewhere are matched to it. Administrator only.
     */
    @PostMapping(value = "/_fetchOsm", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<org.egov.calendar.web.models.AreaFetchResult> fetchOsm(
            @RequestBody org.egov.calendar.web.models.AreaFetchRequest request,
            @RequestHeader(name = AdminKeyGuard.HEADER, required = false) String adminKey) {
        adminKeyGuard.require(adminKey);
        return ResponseEntity.ok(osmImport.fetch(request));
    }

    /**
     * Place names from campaigns for the administrator to check: waiting for a place (NEEDS_MATCHING) and corrected
     * ones (CORRECTED) by default. ?country=Nigeria&status=NEEDS_MATCHING,CORRECTED,CONFIRMED,MATCHED&limit&offset
     */
    @GetMapping(value = "/matches", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> matches(
            @RequestParam(name = "country", required = false) String country,
            @RequestParam(name = "status", required = false) List<String> status,
            @RequestParam(name = "limit", defaultValue = "100") int limit,
            @RequestParam(name = "offset", defaultValue = "0") int offset,
            @RequestHeader(name = AdminKeyGuard.HEADER, required = false) String adminKey) {
        adminKeyGuard.require(adminKey);
        List<Map<String, Object>> list = areaMatches.search(country, status, limit, offset).stream().map(AreaController::view).toList();
        return ResponseEntity.ok(Map.of("ResponseInfo", ResponseInfoFactory.create(null, true), "Matches", list));
    }

    /** The administrator's decision on a name: {"id", "areaKey"? | "areaPath"? | "accept": true}. */
    @PostMapping(value = "/matches/_decide", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> decide(@RequestBody Map<String, Object> body,
                                                      @RequestHeader(name = AdminKeyGuard.HEADER, required = false) String adminKey) {
        adminKeyGuard.require(adminKey);
        Object id = body == null ? null : body.get("id");
        java.util.UUID uuid;
        try {
            uuid = java.util.UUID.fromString(String.valueOf(id));
        } catch (IllegalArgumentException e) {
            throw new CustomException(ErrorCodes.INVALID_AREA_MATCH, "id is required: a match id from GET /v1/areas/matches");
        }
        Object key = body.get("areaKey");
        Object path = body.get("areaPath");
        List<String> areaPath = path instanceof List<?> l ? l.stream().map(String::valueOf).toList() : null;
        var decided = areaMatches.decide(uuid, key == null ? null : String.valueOf(key), areaPath,
                Boolean.TRUE.equals(body.get("accept")));
        return ResponseEntity.ok(Map.of("ResponseInfo", ResponseInfoFactory.create(null, true), "Match", view(decided)));
    }

    private static Map<String, Object> view(org.egov.calendar.repository.AreaMatchRepository.AreaMatch m) {
        Map<String, Object> v = new java.util.LinkedHashMap<>();
        v.put("id", m.id());
        v.put("country", m.countryKey());
        v.put("source", m.source());
        if (!m.hierarchyType().isEmpty()) {
            v.put("hierarchyType", m.hierarchyType());
        }
        v.put("given", m.given());
        v.put("name", m.givenName());
        v.put("parentKey", m.parentKey());
        v.put("areaKey", m.areaKey());
        v.put("method", m.method());
        v.put("status", m.status());
        v.put("lastModifiedTime", m.lastModifiedTime());
        return v;
    }

    /** Upload HCM's boundary export (.xlsx or .csv) for one hierarchy type. */
    @PostMapping(value = "/_upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<AreaUploadResult> upload(@RequestPart("file") MultipartFile file,
                                                   @RequestParam("hierarchyType") String hierarchyType,
                                                   @RequestHeader(name = AdminKeyGuard.HEADER, required = false) String adminKey) throws IOException {
        adminKeyGuard.require(adminKey);
        if (file == null || file.isEmpty()) {
            throw new CustomException(ErrorCodes.INVALID_AREA_FILE, "The file is empty");
        }
        Path tmp = Files.createTempFile("area-list-", ".upload");
        try {
            file.transferTo(tmp);
            return ResponseEntity.ok(areaService.upload(tmp, file.getOriginalFilename(), hierarchyType));
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    /** Countries (no parent), or the places right under a place: parent=nigeria, parent=nigeria/plateau. */
    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<AreaListResponse> children(@RequestParam(name = "parent", required = false) String parent) {
        return ResponseEntity.ok(AreaListResponse.builder().responseInfo(ResponseInfoFactory.create(null, true))
                .areas(areaService.children(parent)).build());
    }

    /** Places of a country by name, for a search box. */
    @GetMapping(value = "/_search", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<AreaListResponse> search(@RequestParam("country") String country, @RequestParam("q") String q) {
        return ResponseEntity.ok(AreaListResponse.builder().responseInfo(ResponseInfoFactory.create(null, true))
                .areas(areaService.search(country, q)).build());
    }

    /** Checks name paths (for example from a partner) and says which place each one means. */
    @PostMapping(value = "/_resolve", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<AreaResolveResult> resolve(@RequestBody(required = false) AreaResolveRequest request) {
        if (request == null || request.getAreas() == null || request.getAreas().isEmpty()) {
            throw new CustomException(ErrorCodes.AREA_NOT_FOUND, "Areas is required: [{\"path\": [\"Nigeria\", \"Plateau\", \"Bassa\"]}]");
        }
        if (request.getAreas().size() > 500) {
            throw new CustomException(ErrorCodes.INVALID_FILTER, "At most 500 areas at a time");
        }
        List<AreaResolveResult.Item> items = new ArrayList<>();
        for (AreaPathInput in : request.getAreas()) {
            AreaResolveResult.Item.ItemBuilder item = AreaResolveResult.Item.builder().path(in.getPath());
            try {
                item.area(AreaService.toInfo(areaService.resolvePath(in.getPath())));
            } catch (CustomException e) {
                e.getErrors().forEach((code, message) -> item.error(ErrorDetail.builder().code(code).message(message).build()));
            }
            items.add(item.build());
        }
        return ResponseEntity.ok(AreaResolveResult.builder().responseInfo(ResponseInfoFactory.create(request.getRequestInfo(), true))
                .results(items).build());
    }

    /** The valid place names of a country as a spreadsheet (CSV), one place per row, to share with partners. */
    @GetMapping(value = "/names.csv")
    public ResponseEntity<String> names(@RequestParam("country") String country) {
        Map<Integer, String> levels = areaService.levelNames(country);
        int depth = levels.keySet().stream().mapToInt(Integer::intValue).max().orElse(1);
        StringBuilder csv = new StringBuilder();
        List<String> header = new ArrayList<>();
        for (int i = 1; i <= depth; i++) {
            header.add(levels.getOrDefault(i, "Level " + i));
        }
        csv.append(String.join(",", header.stream().map(AreaController::csv).toList())).append("\r\n");
        for (AreaRow a : areaService.allOfCountry(country)) {
            String[] names = a.displayPath().split(" / ", -1);
            List<String> cells = new ArrayList<>();
            for (int i = 0; i < depth; i++) {
                cells.add(i < names.length ? csv(names[i]) : "");
            }
            csv.append(String.join(",", cells)).append("\r\n");
        }
        String fileName = "area-names-" + country.trim().replaceAll("[^A-Za-z0-9_-]+", "-") + ".csv";
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(fileName).build().toString())
                .body("\uFEFF" + csv);
    }

    private static String csv(String value) {
        String v = value == null ? "" : value;
        // keep spreadsheet programs from treating a name as a formula
        if (!v.isEmpty() && "=+-@".indexOf(v.charAt(0)) >= 0) {
            v = "'" + v;
        }
        return v.contains(",") || v.contains("\"") || v.contains("\n") ? "\"" + v.replace("\"", "\"\"") + "\"" : v;
    }
}
