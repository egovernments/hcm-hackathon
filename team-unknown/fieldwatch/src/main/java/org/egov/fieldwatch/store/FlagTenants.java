package org.egov.fieldwatch.store;

import org.egov.fieldwatch.config.FieldWatchProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Flags raised before the tenant column existed have no tenant. They were raised by this engine, so they get its tenant once at start.
 * Then every query can ask for its own tenant exactly, and a flag without a tenant can never be counted for every tenant.
 */
@Component
class FlagTenants {
    private static final Logger log = LoggerFactory.getLogger(FlagTenants.class);

    private final JdbcClient db;
    private final FieldWatchProperties properties;

    FlagTenants(JdbcClient db, FieldWatchProperties properties) {
        this.db = db;
        this.properties = properties;
    }

    @EventListener(ApplicationReadyEvent.class)
    void fillIn() {
        String tenant = properties.tenant();
        if (tenant == null || tenant.isBlank()) return;
        int filled = db.sql("UPDATE flag SET tenant = ? WHERE tenant IS NULL").param(tenant).update();
        if (filled > 0) log.info("{} older flags got the tenant of this engine", filled);
    }
}
