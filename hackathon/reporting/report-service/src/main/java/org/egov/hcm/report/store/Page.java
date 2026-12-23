package org.egov.hcm.report.store;

import java.util.List;

public record Page<T>(List<T> items, long totalCount) {
}
