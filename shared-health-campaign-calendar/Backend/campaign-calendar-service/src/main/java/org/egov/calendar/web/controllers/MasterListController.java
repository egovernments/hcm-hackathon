package org.egov.calendar.web.controllers;

import com.fasterxml.jackson.databind.JsonNode;
import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.service.ResponseInfoFactory;
import org.egov.calendar.service.mdms.MasterLists;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The calendar's master lists, asked and answered like DIGIT MDMS's {@code /mdms-v2/v1/_search}: a request with
 * MdmsCriteria (tenantId, moduleDetails with masterDetails names) gets back MdmsRes.module.list. Read only, no sign-in.
 */
@RestController
@RequestMapping("/v1/mdms")
@RequiredArgsConstructor
public class MasterListController {

    static final int MAX_LISTS = 20;

    private final MasterLists masterLists;

    @PostMapping(value = "/_search", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> search(@RequestBody(required = false) JsonNode body) {
        JsonNode criteria = body == null ? null : body.path("MdmsCriteria");
        if (criteria == null || !criteria.path("moduleDetails").isArray()) {
            throw new CustomException(ErrorCodes.INVALID_FILTER,
                    "MdmsCriteria.moduleDetails is required: [{\"moduleName\": \"campaign-calendar\", \"masterDetails\": [{\"name\": \"Languages\"}]}]");
        }
        String tenantId = criteria.path("tenantId").asText("");
        if (tenantId.isBlank()) {
            tenantId = masterLists.tenantId();
        }
        int asked = 0;
        Map<String, Object> res = new LinkedHashMap<>();
        for (JsonNode module : criteria.path("moduleDetails")) {
            String moduleName = module.path("moduleName").asText("");
            Map<String, Object> lists = new LinkedHashMap<>();
            for (JsonNode master : module.path("masterDetails")) {
                if (++asked > MAX_LISTS) {
                    throw new CustomException(ErrorCodes.INVALID_FILTER, "At most " + MAX_LISTS + " lists at a time");
                }
                String name = master.path("name").asText("");
                List<Map<String, Object>> records = masterLists.list(tenantId, moduleName, name);
                if (!records.isEmpty()) {
                    lists.put(name, records);
                }
            }
            if (!lists.isEmpty()) {
                res.put(moduleName, lists);
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ResponseInfo", ResponseInfoFactory.create(null, true));
        out.put("MdmsRes", res);
        return ResponseEntity.ok(out);
    }
}
