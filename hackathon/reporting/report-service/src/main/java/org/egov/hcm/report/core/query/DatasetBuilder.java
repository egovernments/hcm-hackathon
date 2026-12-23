package org.egov.hcm.report.core.query;

import java.util.Set;

interface DatasetBuilder {

    Set<String> tables();

    Set<String> filters();

    String relation(QueryBuilder.Build build);
}
