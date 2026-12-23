package org.egov.hcm.report.core.run;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.egov.hcm.report.adapter.configfile.ConfigFileAdapter;
import org.egov.hcm.report.port.ConfigPort;
import org.junit.jupiter.api.Test;

class OwnerRolesTests {

    static final ConfigPort CONFIG = new ConfigFileAdapter("../../hcm_report_templates.json", "config/role-mapping.json",
            "config/limits.json", "config/boundary-hierarchy.json");
    final OwnerRoles roles = new OwnerRoles(CONFIG);
    final UUID owner = UUID.randomUUID();

    @Test
    void aMappedStoredRoleIsUsed() {
        assertThat(roles.roles("tenant.a", owner, "DISTRICT_SUPERVISOR")).containsExactly("DISTRICT_SUPERVISOR");
    }

    @Test
    void aMissingOrUnknownStoredRoleGivesNoRole() {
        assertThat(roles.roles("tenant.a", owner, null)).isEmpty();
        assertThat(roles.roles("tenant.a", owner, " ")).isEmpty();
        assertThat(roles.roles("tenant.a", owner, "NOT_A_MAPPED_ROLE")).isEmpty();
    }

    @Test
    void untilTheDirectoryLookupArrivesRolesAreNotConfirmed() {
        assertThat(roles.confirmed()).isFalse();
    }
}
