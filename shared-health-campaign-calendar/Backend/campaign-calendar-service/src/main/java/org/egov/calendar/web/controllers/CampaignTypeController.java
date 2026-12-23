package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.config.AdminKeyGuard;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.CampaignTypeRepository.CampaignTypeRow;
import org.egov.calendar.service.CampaignTypeService;
import org.egov.calendar.service.ResponseInfoFactory;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** The fixed list of campaign types: for the partner form's dropdown, and for the administrator to extend. */
@RestController
@RequestMapping("/v1/campaign-types")
@RequiredArgsConstructor
public class CampaignTypeController {

    private final CampaignTypeService service;
    private final AdminKeyGuard adminKeyGuard;

    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> list() {
        return ResponseEntity.ok(Map.of("ResponseInfo", ResponseInfoFactory.create(null, true),
                "CampaignTypes", service.all().stream().map(CampaignTypeController::view).toList()));
    }

    /** {"CampaignType": {"code": "SMC", "name": "...", "aliases": ["MR-DN", ...], "disease": "MALARIA"}} (header X-Admin-Key). */
    @PostMapping(value = "/_upsert", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    @SuppressWarnings("unchecked")
    public ResponseEntity<Map<String, Object>> upsert(@RequestBody(required = false) Map<String, Object> body,
                                                      @RequestHeader(name = AdminKeyGuard.HEADER, required = false) String key) {
        adminKeyGuard.require(key);
        Object t = body == null ? null : body.get("CampaignType");
        if (!(t instanceof Map<?, ?> m)) {
            throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_TYPE, "CampaignType with code and name is required");
        }
        Object aliases = m.get("aliases");
        CampaignTypeRow row = service.upsert(m.get("code") == null ? null : String.valueOf(m.get("code")),
                m.get("name") == null ? null : String.valueOf(m.get("name")),
                aliases instanceof List<?> l ? l.stream().map(String::valueOf).toList() : List.of(),
                m.get("disease") == null ? null : String.valueOf(m.get("disease")));
        return ResponseEntity.ok(Map.of("ResponseInfo", ResponseInfoFactory.create(null, true), "CampaignType", view(row)));
    }

    static Map<String, Object> view(CampaignTypeRow r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("code", r.code());
        m.put("name", r.name());
        m.put("aliases", r.aliases());
        m.put("disease", r.disease());
        return m;
    }
}
