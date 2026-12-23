package org.egov.hcm.report.core.run;

import java.util.List;
import java.util.UUID;
import org.egov.hcm.report.port.ConfigPort;
import org.springframework.stereotype.Component;

/**
 * The roles a schedule owner holds now, for a dispatch that has no login token.
 * Pending: until the user directory lookup is merged this returns the role stored when the schedule was made
 * (assumption A-9 in the rulebook), and {@link #confirmed()} is false so scheduled runs leave out personal data.
 */
@Component
public class OwnerRoles {

    private final ConfigPort config;

    public OwnerRoles(ConfigPort config) {
        this.config = config;
    }

    public List<String> roles(String tenantId, UUID owner, String storedRole) {
        if (storedRole == null || storedRole.isBlank() || config.role(storedRole).isEmpty()) {
            return List.of();
        }
        return List.of(storedRole);
    }

    public boolean confirmed() {
        return false;
    }
}
