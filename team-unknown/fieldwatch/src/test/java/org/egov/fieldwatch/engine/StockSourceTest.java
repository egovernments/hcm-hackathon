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
import org.egov.fieldwatch.engine.StockSource.Given;
import org.egov.fieldwatch.engine.StockSource.Kind;
import org.egov.fieldwatch.engine.StockSource.Movement;
import org.egov.fieldwatch.engine.StockSource.Route;
import org.egov.fieldwatch.engine.StockSource.Shipment;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * Reads stock and what was given out from a small made-up HCM database, with the columns of HCM 2.2's stock and project
 * services. The campaign day is 12 June.
 */
class StockSourceTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static EmbeddedPostgres postgres;
    private static JdbcClient admin;
    private static HcmDatabase hcm;
    private static StockSource stock;

    @BeforeAll
    static void start() throws IOException {
        postgres = EmbeddedPostgres.start();
        admin = JdbcClient.create(postgres.getPostgresDatabase());
        admin.sql("""
                CREATE TABLE boundary_relationship (tenantid text, hierarchytype text, code text, ancestralmaterializedpath text);
                CREATE SCHEMA aa;
                CREATE TABLE aa.eg_cm_campaign_details (tenantid text, campaignnumber text, projectid text, hierarchytype text);
                CREATE TABLE aa.project (id text, tenantid text, projecthierarchy text, additionaldetails jsonb);
                CREATE TABLE aa.project_address (projectid text, boundary text);
                CREATE TABLE aa.stock (id text, tenantid text, productvariantid text, quantity bigint, referenceid text,
                    referenceidtype text, transactiontype text, transactionreason text, sendertype text, senderid text,
                    receivertype text, receiverid text, additionaldetails jsonb, createdtime bigint, isdeleted boolean,
                    lastmodifiedtime bigint, waybillnumber text, clientreferenceid text);
                CREATE TABLE aa.project_task (id text, tenantid text, projectid text, status text, clientcreatedby text,
                    additionaldetails jsonb, createdtime bigint, isdeleted boolean,
                    createdby text GENERATED ALWAYS AS (clientcreatedby) STORED);
                CREATE TABLE aa.task_resource (id text, tenantid text, taskid text, productvariantid text, quantity double precision,
                    isdelivered boolean, createdtime bigint, isdeleted boolean, createdby text);
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'v1', 'c|s1|d1|b1');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN'), ('aa', 'CMP-2', 'root2', 'ADMIN');
                INSERT INTO aa.project VALUES ('root', 'aa', NULL), ('v1', 'aa', 'root.v1'), ('other', 'aa', 'root2.other');
                INSERT INTO aa.project_address VALUES ('v1', 'v1'), ('other', 'v1');
                """).update();
        move(admin, "s1", "WAREHOUSE", "wh", "STAFF", "u1", 300, "ACCEPTED", "2026-06-08T08:00", "v1");
        move(admin, "s2", "WAREHOUSE", "wh", "STAFF", "u1", 50, "IN_TRANSIT", "2026-06-11T08:00", "v1");
        move(admin, "s3", "WAREHOUSE", "wh", "STAFF", "u1", 40, null, "2026-06-11T09:00", "v1"); // older app: no status
        move(admin, "s4", "STAFF", "u1", "WAREHOUSE", "wh", 12, null, "2026-06-12T18:00", "v1");
        move(admin, "s5", "WAREHOUSE", "wh", "WAREHOUSE", "wh2", 900, "ACCEPTED", "2026-06-08T07:00", "v1"); // between warehouses
        move(admin, "s6", "WAREHOUSE", "wh", "STAFF", "u2", 70, "ACCEPTED", "2026-06-08T08:00", "other"); // another campaign
        move(admin, "s7", "WAREHOUSE", "wh", "STAFF", "u1", 99, "ACCEPTED", "2026-06-13T08:00", "v1"); // after the day
        task(admin, "t1", "u1", "v1", "ADMINISTRATION_SUCCESS", "3", "1", "2026-06-11T10:00", true);
        task(admin, "t2", "u1", "v1", "ADMINISTRATION_SUCCESS", "3", "1", "2026-06-12T10:00", true);
        task(admin, "t3", "u1", "v1", "DELIVERED", "3", "2", "2026-06-12T10:00", true); // take-home dose: same pack
        task(admin, "t4", "u1", "v1", "VISITED", null, null, "2026-06-12T11:00", true); // redose: a new pack
        task(admin, "t5", "u1", "v1", "ADMINISTRATION_SUCCESS", "3", "1", "2026-06-12T12:00", false); // not delivered
        task(admin, "t6", "u2", "other", "ADMINISTRATION_SUCCESS", "3", "1", "2026-06-12T10:00", true);
        task(admin, "t7", "u1", "v1", "ADMINISTRATION_SUCCESS", "2", "1", "2026-05-20T10:00", true);
        var properties = new FieldWatchProperties("made-up-salt-for-tests", ZONE, "aa", "CMP-1", LocalDate.of(2026, 6, 12),
                List.of("three", "four", "five"), List.of(), 0, 0,
                "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        hcm = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
        stock = new StockSource(hcm, TestSettings.TUNING);
    }

    @AfterAll
    static void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    static Instant at(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant();
    }

    static void move(JdbcClient admin, String id, String senderType, String sender, String receiverType, String receiver, long quantity,
                     String status, String serverTime, String project) {
        String details = status == null ? "{\"fields\": [{\"key\": \"sku\", \"value\": \"SPAQ 1\"}]}"
                : "{\"fields\": [{\"key\": \"status\", \"value\": \"" + status + "\"}]}";
        admin.sql("INSERT INTO aa.stock VALUES (?, 'aa', 'pv1', ?, ?, 'PROJECT', 'DISPATCHED', NULL, ?, ?, ?, ?, ?::jsonb, ?, false)")
                .params(id, quantity, project, senderType, sender, receiverType, receiver, details, at(serverTime).toEpochMilli()).update();
    }

    static void task(JdbcClient admin, String id, String worker, String project, String status, String cycle, String dose,
                     String serverTime, boolean delivered) {
        String details = cycle == null ? "{\"fields\": []}"
                : "{\"fields\": [{\"key\": \"cycleIndex\", \"value\": \"" + cycle + "\"}, {\"key\": \"doseIndex\", \"value\": \"" + dose + "\"}]}";
        long time = at(serverTime).toEpochMilli();
        admin.sql("INSERT INTO aa.project_task VALUES (?, 'aa', ?, ?, ?, ?::jsonb, ?, false)")
                .params(id, project, status, worker, details, time).update();
        admin.sql("INSERT INTO aa.task_resource VALUES (?, 'aa', ?, 'pv1', 1, ?, ?, false, ?)")
                .params("r" + id, id, delivered, time, worker).update();
    }

    @Test
    void readsIssuesAndReturnsOfThisCampaignsWorkersUpToTheEndOfTheDay() {
        List<Movement> moved = stock.movements();
        assertThat(moved).extracting(Movement::kind, Movement::status, Movement::quantity).containsExactly(
                org.assertj.core.groups.Tuple.tuple(Kind.ISSUE, "ACCEPTED", 300L),
                org.assertj.core.groups.Tuple.tuple(Kind.ISSUE, "IN_TRANSIT", 50L),
                org.assertj.core.groups.Tuple.tuple(Kind.ISSUE, "ACCEPTED", 40L),
                org.assertj.core.groups.Tuple.tuple(Kind.RETURN, "ACCEPTED", 12L)); // older app: no status
        assertThat(moved).extracting(Movement::workerRef).containsOnly(moved.get(0).workerRef());
        assertThat(moved.get(0).workerRef()).matches("W-[0-9A-F]{10}");
        assertThat(moved.get(0).areaPath()).isEqualTo("d1/b1/v1/");
        assertThat(moved.get(3).at()).isEqualTo(at("2026-06-12T18:00"));
    }

    @Test
    void countsFirstDosesAndRedosesByRoundAndNotTakeHomeDosesOrUndelivered() {
        List<Given> given = stock.given();
        assertThat(given).extracting(Given::cycle, Given::quantity).containsExactlyInAnyOrder(
                org.assertj.core.groups.Tuple.tuple(2, 1L), org.assertj.core.groups.Tuple.tuple(3, 2L),
                org.assertj.core.groups.Tuple.tuple(1, 1L)); // the redose has no round, so it counts in round 1
        Given round3 = given.stream().filter(g -> g.cycle() == 3).findFirst().orElseThrow();
        assertThat(round3.firstAt()).isEqualTo(at("2026-06-11T10:00"));
        assertThat(round3.lastAt()).isEqualTo(at("2026-06-12T10:00"));
        assertThat(round3.workerRef()).isEqualTo(stock.movements().get(0).workerRef()); // the same person in stock and tasks
    }

    /** Azithromycin is given in millilitres and moved in bottles. Without this, nearly every worker of such a campaign was flagged. */
    @Test
    void aProductThatIsNotGivenInWholePacksIsLeftOut() {
        String dose = """
                {"projectType": {"cycles": [{"deliveries": [{"doseCriteria": [
                  {"ProductVariants": [{"productVariantId": "pv1", "quantity": %s}]},
                  {"ProductVariants": [{"productVariantId": "pv2", "quantity": 1}]}]}]}]}}""";
        try {
            admin.sql("UPDATE aa.project SET additionaldetails = ?::jsonb WHERE id = 'root'").param(dose.formatted("1")).update();
            assertThat(new StockSource(hcm, TestSettings.TUNING).given()).hasSize(3);
            admin.sql("UPDATE aa.project SET additionaldetails = ?::jsonb WHERE id = 'root'").param(dose.formatted("4")).update();
            StockSource millilitres = new StockSource(hcm, TestSettings.TUNING);
            assertThat(millilitres.given()).isEmpty();
            assertThat(millilitres.movements()).isEmpty();
        } finally {
            admin.sql("UPDATE aa.project SET additionaldetails = NULL").update();
        }
    }

    /**
     * Open shipments: still in transit at the end of the day, confirmed only after it, or (older app) sent with a waybill that no
     * RECEIVED record matched by then. Every product counts, even one that is not given in whole packs, because a bottle of
     * azithromycin or a bale of nets that nobody confirmed is just as missing.
     */
    @Test
    void readsShipmentsNobodyHadConfirmedByTheEndOfTheDayOnEveryRoute() {
        String bottles = "{\"projectType\": {\"cycles\": [{\"deliveries\": [{\"doseCriteria\": "
                + "[{\"ProductVariants\": [{\"productVariantId\": \"pv1\", \"quantity\": 4}]}]}]}]}}";
        try {
            admin.sql("UPDATE aa.project SET additionaldetails = ?::jsonb WHERE id = 'root'").param(bottles).update();
            move(admin, "o1", "STAFF", "u1", "WAREHOUSE", "wh", 20, "IN_TRANSIT", "2026-06-10T09:00", "v1");
            move(admin, "o2", "WAREHOUSE", "wh", "WAREHOUSE", "wh2", 5000, "IN_TRANSIT", "2026-06-05T09:00", "v1");
            move(admin, "o3", "WAREHOUSE", "wh", "STAFF", "u1", 60, "ACCEPTED", "2026-06-09T09:00", "v1"); // confirmed on 14 June
            move(admin, "o4", "WAREHOUSE", "wh", "STAFF", "u1", 70, "ACCEPTED", "2026-06-09T10:00", "v1"); // confirmed on 12 June
            admin.sql("UPDATE aa.stock SET lastmodifiedtime = ? WHERE id = 'o3'").param(at("2026-06-14T08:00").toEpochMilli()).update();
            admin.sql("UPDATE aa.stock SET lastmodifiedtime = ? WHERE id = 'o4'").param(at("2026-06-12T08:00").toEpochMilli()).update();
            // Older app: no status; the receiver records RECEIVED with the same waybill
            waybill("o5", 80, "WB5", "2026-06-08T10:00", null);
            waybill("o6", 90, "WB6", "2026-06-08T11:00", "2026-06-08T15:00");
            waybill("o7", 15, "WB7", "2026-06-08T12:00", "2026-06-13T09:00"); // received after the day
            move(admin, "o8", "STAFF", "u1", "WAREHOUSE", "wh", 5, null, "2026-06-07T10:00", "v1"); // no waybill: cannot tell
            move(admin, "o9", "WAREHOUSE", "wh", "STAFF", "u1", 25, "IN_TRANSIT", "2026-06-08T13:00", "v1"); // status not updated,
            receipt("o9", "WB9", "2026-06-09T08:00");                                                      // but received
            List<Shipment> open = new StockSource(hcm, TestSettings.TUNING).openShipments();
            assertThat(open).extracting(Shipment::route, Shipment::quantity).containsExactly(
                    org.assertj.core.groups.Tuple.tuple(Route.BETWEEN_STORES, 5000L),
                    org.assertj.core.groups.Tuple.tuple(Route.TO_WORKER, 80L),
                    org.assertj.core.groups.Tuple.tuple(Route.TO_WORKER, 15L),
                    org.assertj.core.groups.Tuple.tuple(Route.TO_WORKER, 60L),
                    org.assertj.core.groups.Tuple.tuple(Route.RETURN_TO_STORE, 20L),
                    org.assertj.core.groups.Tuple.tuple(Route.TO_WORKER, 50L));
            String worker = open.get(1).workerRef();
            assertThat(worker).matches("W-[0-9A-F]{10}");
            assertThat(open).extracting(Shipment::workerRef).containsExactly(null, worker, worker, worker, worker, worker);
            assertThat(open).extracting(Shipment::areaPath).containsOnly("d1/b1/v1/");
            assertThat(open.get(0).sentAt()).isEqualTo(at("2026-06-05T09:00"));
        } finally {
            admin.sql("DELETE FROM aa.stock WHERE id LIKE 'o%' OR id LIKE 'r%'").update();
            admin.sql("UPDATE aa.project SET additionaldetails = NULL").update();
        }
    }

    /** An older-app issue to worker u1 with a waybill, and its RECEIVED record if it came. */
    private static void waybill(String id, long quantity, String number, String sent, String received) {
        move(admin, id, "WAREHOUSE", "wh", "STAFF", "u1", quantity, null, sent, "v1");
        if (received != null) receipt(id, number, received);
        admin.sql("UPDATE aa.stock SET waybillnumber = ? WHERE id = ?").params(number, id).update();
    }

    private static void receipt(String id, String number, String at) {
        admin.sql("UPDATE aa.stock SET waybillnumber = ? WHERE id = ?").params(number, id).update();
        admin.sql("INSERT INTO aa.stock (id, tenantid, transactiontype, waybillnumber, createdtime, isdeleted) VALUES (?, 'aa', 'RECEIVED', ?, ?, false)")
                .params("r" + id, number, at(at).toEpochMilli()).update();
    }

    /**
     * Field app v2.1: a CDD who scans the store's QR code saves a RECEIVED record naming the dispatch, and the dispatch stays
     * IN_TRANSIT. It counts as accepted, unless the scan reached the server only after the day.
     */
    @Test
    void aDispatchACddReceivedByScanningTheQrCodeCountsAsAccepted() {
        try {
            move(admin, "c1", "WAREHOUSE", "wh", "STAFF", "u1", 70, "IN_TRANSIT", "2026-06-09T08:00", "v1");
            move(admin, "c2", "WAREHOUSE", "wh", "STAFF", "u1", 30, "IN_TRANSIT", "2026-06-09T09:00", "v1");
            admin.sql("UPDATE aa.stock SET clientreferenceid = id WHERE id IN ('c1', 'c2')").update();
            scan("c1", "2026-06-09T12:00");
            scan("c2", "2026-06-13T09:00"); // after the day
            StockSource fresh = new StockSource(hcm, TestSettings.TUNING);
            assertThat(fresh.movements()).extracting(Movement::status, Movement::quantity).containsExactly(
                    org.assertj.core.groups.Tuple.tuple("ACCEPTED", 300L),
                    org.assertj.core.groups.Tuple.tuple("ACCEPTED", 70L),
                    org.assertj.core.groups.Tuple.tuple("IN_TRANSIT", 30L),
                    org.assertj.core.groups.Tuple.tuple("IN_TRANSIT", 50L),
                    org.assertj.core.groups.Tuple.tuple("ACCEPTED", 40L),
                    org.assertj.core.groups.Tuple.tuple("ACCEPTED", 12L));
            assertThat(fresh.openShipments()).extracting(Shipment::quantity).containsExactly(30L, 50L);
        } finally {
            admin.sql("DELETE FROM aa.stock WHERE id LIKE 'c%' OR id LIKE 'rc%'").update();
        }
    }

    /** The RECEIVED record the v2.1 app saves when a CDD scans the QR code of a dispatch. */
    private static void scan(String dispatch, String at) {
        admin.sql("INSERT INTO aa.stock (id, tenantid, transactiontype, receivertype, receiverid, additionaldetails, createdtime, isdeleted) "
                + "VALUES (?, 'aa', 'RECEIVED', 'STAFF', 'u1', ?::jsonb, ?, false)")
                .params("r" + dispatch, "{\"fields\": [{\"key\": \"dispatchClientReferenceId\", \"value\": \"" + dispatch + "\"}]}",
                        at(at).toEpochMilli()).update();
    }

    @Test
    void readsTheSharedDatabaseOnlyOnce() {
        assertThat(stock.movements()).isSameAs(stock.movements());
        assertThat(stock.given()).isSameAs(stock.given());
        assertThat(stock.openShipments()).isSameAs(stock.openShipments());
    }

    @Test
    void aRoundNumberThatIsMissingOrNotANumberIsRoundOne() {
        assertThat(StockSource.cycle(null)).isEqualTo(1);
        assertThat(StockSource.cycle("x")).isEqualTo(1);
        assertThat(StockSource.cycle("4")).isEqualTo(4);
    }
}
