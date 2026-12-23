package org.egov.hcm.report.port;

import java.util.List;

public interface UserDirectoryPort {

    record Jurisdiction(String boundaryCode, String boundaryType) {
    }

    List<Jurisdiction> jurisdictions(String tenantId, String userUuid);

    List<String> roles(String tenantId, String userUuid);
}
