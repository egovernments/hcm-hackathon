package org.egov.hcm.report.port;

import java.util.Collection;
import java.util.Map;

public interface LocalizationPort {

    Map<String, String> labels(String tenantId, String locale, Collection<String> codes);
}
