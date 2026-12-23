package org.egov.hcm.report.port;

import java.util.List;
import java.util.Map;
import java.util.function.Predicate;
import org.egov.hcm.report.core.scope.ResolvedScope;

public interface AnalyticsStorePort {

    String TENANT = "{tenant_id:String}";
    String CONTEXT = "{context_id:String}";
    String CAMPAIGN = "{campaign_number:String}";
    String SCOPE_CODES = "{scope_codes:Array(String)}";
    String SCOPE_LEVEL = "{scope_level:UInt8}";
    String USER = "{user_id:String}";

    enum Lookup { CONTEXTS, BOUNDARY_PATHS, LABELS }

    record Caller(String tenantId, String userUuid, String contextId) {
    }

    long stream(ResolvedScope scope, String sql, Map<String, Object> params, Predicate<Map<String, Object>> row);

    List<Map<String, Object>> list(ResolvedScope scope, String sql, Map<String, Object> params);

    void register(Lookup lookup, String sql);

    List<Map<String, Object>> lookup(Lookup lookup, Caller caller, Map<String, Object> params);
}
