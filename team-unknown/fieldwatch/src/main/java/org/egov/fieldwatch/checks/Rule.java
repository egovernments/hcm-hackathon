package org.egov.fieldwatch.checks;

import java.util.Map;

public record Rule(String id, int version, String check, String title, String severity, Map<String, Object> params,
                   String explanation, String innocentReason, boolean enabled) {
    public int intParam(String name) {
        return ((Number) params.get(name)).intValue();
    }
}
