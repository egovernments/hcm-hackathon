package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.WarehouseSource.Count;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Reads warehouse counts from a small made-up HCM database. The campaign day is 15 January. */
class WarehouseSourceTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static EmbeddedPostgres postgres;
    private static HcmDatabase hcm;
    private static List<Count> counts;

    @BeforeAll
    static void start() throws IOException {
        postgres = EmbeddedPostgres.start();
        JdbcClient admin = JdbcClient.create(postgres.getPostgresDatabase());
        admin.sql("""
                CREATE TABLE boundary_relationship (tenantid text, hierarchytype text, code text, ancestralmaterializedpath text);
                CREATE SCHEMA aa;
                CREATE TABLE aa.eg_cm_campaign_details (tenantid text, campaignnumber text, projectid text, hierarchytype text);
                CREATE TABLE aa.project (id text, tenantid text, projecthierarchy text);
                CREATE TABLE aa.project_address (projectid text, boundary text);
                CREATE TABLE aa.stock_reconciliation_log (tenantid text, referenceidtype text, referenceid text, facilityid text,
                    productvariantid text, calculatedcount int, physicalrecordedcount int, createdtime bigint, isdeleted boolean);
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'v1', 'c|s1|d1|b1'), ('aa', 'ADMIN', 'v2', 'c|s1|d1|b1'), ('aa', 'ADMIN', 'd1', 'c|s1');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN'), ('aa', 'CMP-2', 'root2', 'ADMIN');
                INSERT INTO aa.project VALUES ('root', 'aa', NULL), ('v1', 'aa', 'root.v1'), ('v2', 'aa', 'root.v2'),
                    ('other', 'aa', 'root2.other'), ('district', 'aa', 'root.district');
                INSERT INTO aa.project_address VALUES ('v1', 'v1'), ('v2', 'v2'), ('other', 'v1'), ('district', 'd1');
                """).update();
        count(admin, "v1", "store1", "P1", 100, 60, "2026-01-15T10:00", false);
        count(admin, "v1", "store1", "P1", 100, 95, "2026-01-15T16:00", false); // counted again: this one is right
        count(admin, "v1", "store1", "P2", -20, 0, "2026-01-15T16:00", false);
        count(admin, "v1", "store2", "P1", 50, 50, "2026-01-15T00:00", null);
        count(admin, "v2", "store3", "P1", 10, 0, "2026-01-15T16:00", true); // deleted
        count(admin, "v2", "store3", "P1", 10, null, "2026-01-15T16:00", false); // nothing counted
        count(admin, "v2", "store3", "P1", 10, 0, "2026-01-14T23:59", false); // the day before
        count(admin, "v2", "store3", "P1", 10, 0, "2026-01-16T00:00", false); // the day after
        count(admin, "other", "store4", "P1", 10, 0, "2026-01-15T16:00", false); // another campaign
        count(admin, "district", "store5", "P1", 10, 0, "2026-01-15T16:00", false); // a district store
        var properties = new FieldWatchProperties("made-up-salt-for-tests", ZONE, "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0,
                "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        hcm = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
        counts = new WarehouseSource(hcm).counts();
    }

    @AfterAll
    static void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    private static Instant at(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant();
    }

    private static void count(JdbcClient admin, String project, String store, String product, int expected, Integer counted, String when, Boolean deleted) {
        admin.sql("INSERT INTO aa.stock_reconciliation_log VALUES ('aa', 'PROJECT', ?, ?, ?, ?, ?, ?, ?)")
                .params(project, store, product, expected, counted, at(when).toEpochMilli(), deleted).update();
    }

    @Test
    void readsTheLastCountOfTheDayPerWarehouseAndProduct() {
        assertThat(counts).containsExactlyInAnyOrder(new Count("d1/b1/v1/", "P1", 100, 95, at("2026-01-15T16:00")),
                new Count("d1/b1/v1/", "P2", -20, 0, at("2026-01-15T16:00")), new Count("d1/b1/v1/", "P1", 50, 50, at("2026-01-15T00:00")));
    }
}
