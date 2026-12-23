package org.egov.hcm.report.core.query;

import java.util.Set;
import org.egov.hcm.report.port.AnalyticsStorePort;

interface DatasetBuilder {

    Set<String> tables();

    Set<String> filters();

    default String campaign() {
        return AnalyticsStorePort.CAMPAIGN;
    }

    default Set<String> notAdditive() {
        return Set.of();
    }

    String relation(QueryBuilder.Build build);
}
