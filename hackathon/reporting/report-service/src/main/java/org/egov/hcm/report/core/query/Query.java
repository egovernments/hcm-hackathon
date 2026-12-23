package org.egov.hcm.report.core.query;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public record Query(String sql, Map<String, Object> params, List<OutputColumn> columns) {

    public Query {
        params = Collections.unmodifiableMap(new LinkedHashMap<>(params));
        columns = List.copyOf(columns);
    }
}
