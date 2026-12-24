package org.egov.calendar.service.mdms;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.repository.MasterListRepository;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * The calendar's master lists from its own database, in DIGIT MDMS's shape (module campaign-calendar, one record per
 * row). Read only. An empty list when a list has no records or cannot be read: the caller then uses its own data, so
 * nothing depends on these tables.
 */
@Slf4j
@Service
public class MasterLists {

    private final MasterListRepository repository;
    private final CalendarProperties.Mdms settings;
    private final ObjectMapper json;

    public MasterLists(MasterListRepository repository, CalendarProperties properties, ObjectMapper json) {
        this.repository = repository;
        this.settings = properties.getMdms();
        this.json = json;
    }

    public String tenantId() {
        return settings.getTenantId();
    }

    public String moduleName() {
        return settings.getModuleName();
    }

    /** One list of the calendar's module, on the calendar's tenant. */
    public List<Map<String, Object>> list(String name) {
        return list(settings.getTenantId(), settings.getModuleName(), name);
    }

    /** One list ("Languages") of a module ("campaign-calendar") on a tenant, or an empty list. */
    public List<Map<String, Object>> list(String tenantId, String module, String name) {
        if (!StringUtils.hasText(tenantId) || !StringUtils.hasText(module) || !StringUtils.hasText(name)) {
            return List.of();
        }
        try {
            List<Map<String, Object>> out = new ArrayList<>();
            for (String record : repository.records(tenantId.trim(), module.trim() + "." + name.trim())) {
                out.add(json.readValue(record, new TypeReference<Map<String, Object>>() {
                }));
            }
            return out;
        } catch (Exception e) {
            log.warn("Master list {}.{} could not be read ({}); the service's own data is used", module, name,
                    e.getClass().getSimpleName());
            return List.of();
        }
    }
}
