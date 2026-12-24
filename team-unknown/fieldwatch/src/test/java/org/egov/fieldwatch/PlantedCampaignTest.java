package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.egov.fieldwatch.engine.EngineRunner;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * A made-up campaign with known answers, read, checked and stored by the whole engine with the real rules.yaml.
 * Each worker is one case: over a limit, exactly at it, or something that must not count. No other flag may appear.
 */
@SpringBootTest
class PlantedCampaignTest {
    private static final String SALT = "made-up-salt-for-tests";
    private static final long SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
    private static final long START = LocalDate.of(2026, 1, 15).atStartOfDay(ZoneId.of("Asia/Kolkata")).toInstant().toEpochMilli();
    private static final String GIVEN = "ADMINISTRATION_SUCCESS", OTHER_STRENGTH = "gave the other strength to a child who had one";

    private static EmbeddedPostgres postgres;
    private static final List<Object[]> PLACES = new ArrayList<>();
    private static final List<Object[]> HOMES = new ArrayList<>();
    private static final List<Object[]> EDITED = new ArrayList<>();
    private static final Map<String, List<String>> EXPECTED = new TreeMap<>();
    private static final List<Object[]> TASKS = new ArrayList<>(), PACKS = new ArrayList<>(), STOCK = new ArrayList<>();

    @Autowired EngineRunner engine;
    @Autowired JdbcClient flags;

    /** Packs counted in the warehouse of an area, where the records say 1,000. */
    private static final Map<String, Integer> COUNTS = new TreeMap<>();

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry registry) throws IOException {
        postgres = EmbeddedPostgres.start();
        plantDeliveries();
        plantStockAndCoverage();
        plantRepeats();
        fill();
        plantRepeatTables();
        String login = "://postgres:postgres@localhost:" + postgres.getPort() + "/template1";
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.database-url", () -> "postgresql" + login);
        registry.add("fieldwatch.salt", () -> SALT);
        registry.add("fieldwatch.tenant", () -> "aa");
        registry.add("fieldwatch.campaign", () -> "CMP-1");
        registry.add("fieldwatch.day", () -> "2026-01-15");
        registry.add("fieldwatch.run-every-ms", () -> "200");
    }

    @Test
    void raisesExactlyTheFlagsThatWerePlanted() {
        await().atMost(Duration.ofSeconds(30)).until(() -> "ready".equals(engine.state()));
        Map<String, String> names = new TreeMap<>();
        EXPECTED.keySet().forEach(who -> names.put(who.endsWith("/") ? who : ref(who), who));
        Map<String, List<String>> raised = new TreeMap<>();
        flags.sql("SELECT coalesce(worker_ref, area_path), rule_id FROM flag ORDER BY rule_id").query((rs, n) -> raised
                .computeIfAbsent(names.getOrDefault(rs.getString(1), rs.getString(1)), who -> new ArrayList<>()).add(rs.getString(2))).list();
        Map<String, List<String>> expected = new TreeMap<>(EXPECTED);
        expected.values().removeIf(List::isEmpty);
        assertThat(raised).isEqualTo(expected);
        assertThat(EXPECTED).hasSizeGreaterThan(raised.size() + 15); // the cases that must stay quiet are really there
    }

    /** Every case about the day's records, with the rules it has to raise. */
    private static void plantDeliveries() {
        // Too many deliveries in a short time: more than 20 within 10 minutes
        burst(worker("21 in under ten minutes", "R-RATE-01"), 21, 29 * SECOND);
        burst(worker("exactly 20 in ten minutes"), 20, 10 * SECOND);
        burst(worker("21 over a full ten minutes"), 21, 30 * SECOND);
        String again = worker("30 records of 15 children");
        for (int i = 0; i < 30; i++) task(again, "f1", "again-" + i % 15, GIVEN, START + 16 * HOUR + i * 10 * SECOND, START + 17 * HOUR, "1", i < 15 ? 1 : 0);
        String refused = worker("30 refusals"), other = worker("burst in another campaign"), clock = worker("burst with a wrong phone clock");
        for (int i = 0; i < 30; i++) {
            long at = START + 16 * HOUR + i * 10 * SECOND;
            task(refused, "f1", "refused-" + i, "BENEFICIARY_REFUSED", at, at + HOUR, "1", 0);
            task(other, "other", "other-" + i, GIVEN, at, at + HOUR, "1", 1);
            task(clock, "f1", "clock-" + i, GIVEN, at, at - HOUR, "1", 0);
        }

        plantAgeChanges();

        // Outside working hours: more than 4 before 08:00 or from 17:00
        String late = worker("5 after five in the afternoon", "R-HOURS-01"), four = worker("exactly 4 after five in the afternoon");
        for (int i = 0; i < 5; i++) one(late, START + 17 * HOUR + i * 10 * MINUTE);
        for (int i = 0; i < 4; i++) one(four, START + 17 * HOUR + i * 10 * MINUTE);
        one(four, START + 17 * HOUR - 1); // and every worker starts at 08:00 sharp, which is inside too

        // Many homes at one spot: more than 20, and more than half of the worker's day
        homes(worker("21 of 31 homes at one spot", "R-SPOT-01"), 21, 0);
        homes(worker("exactly 20 homes at one spot"), 20, 0);
        homes(worker("30 of 60 homes at one spot"), 30, 20);
        String self = worker("registered the 21 homes at this spot too", "R-SPOT-01"), neighbours = worker("others registered the 21 homes at this spot");
        homes(self, 21, 0);
        homes(neighbours, 21, 0);
        HOMES.add(new Object[] {self, self});
        HOMES.add(new Object[] {neighbours, self});
        stuck(worker("one position 21 times, a home every 90 seconds"), 90_000);
        stuck(worker("one position 21 times, a home every 89 seconds", "R-SPOT-01"), 89_000);
        for (int i = 0; i < 7; i++) homes(worker("from home to home " + i), 0, 5); // so the usual worker of this block does walk
        for (int i = 0; i < 5; i++) { // a school day: everyone in block b4 stays at one spot
            String name = named("the whole block stays at one spot " + i);
            for (int home = 0; home < 25; home++) {
                long at = START + 9 * HOUR + home * 5 * MINUTE;
                task(name, "h1", name + at, GIVEN, at, at + HOUR, "1", 0);
                PLACES.add(new Object[] {name + at, 12.5});
            }
        }

        // Late or missing sync: over 24 hours, or nothing sent all day while others in the block worked
        task(worker("a record took over 24 hours", "R-SYNC-01"), "f1", "slow", GIVEN, START + 12 * HOUR + 1, START + 36 * HOUR + 2, "1", 1);
        task(worker("a record took exactly 24 hours"), "f1", "slow2", GIVEN, START + 12 * HOUR + 1, START + 36 * HOUR + 1, "1", 1);
        issue(yesterday("nothing sent all day", "f1", "R-SYNC-01"), 10);
        for (int i = 0; i < 3; i++) issue(yesterday("the whole block rests " + i, "g1"), 10);
    }

    private static void plantStockAndCoverage() {
        // More stock given out than received: over 5% and at least 10 packs, or a product never received
        issue(gave("12 packs more", 52, "R-LOAD-01"), 40);
        issue(gave("9 packs more", 49), 40);
        issue(gave("exactly 5% more", 420), 400);
        gave("never received any", 6, "R-LOAD-01");
        String transit = gave("not accepted yet", 40, "R-LOAD-01", "R-LOAD-03"); // and unconfirmed for 20 days: R-LOAD-03 too
        issue(transit, 20);
        move(transit, 20, "IN_TRANSIT", START - 20 * DAY);
        String recent = gave("unconfirmed for two days", 20); // R-LOAD-03 waits three days
        issue(recent, 20);
        move(recent, 10, "IN_TRANSIT", START - DAY);
        String second = gave("second doses", 10);
        for (int i = 0; i < 20; i++) task(second, "f1", "second-" + i, GIVEN, START + 15 * HOUR + i * 5 * MINUTE, START + 17 * HOUR, "2", 1);
        issue(second, 10);

        // Not returned after the round: over 20% and at least 30 packs
        issue(finished("40 of 100 missing", 60, 9, "R-LOAD-02"), 100);
        issue(finished("exactly 20% missing", 160, 9), 200);
        issue(finished("29 missing", 71, 9), 100);
        issue(finished("the round is still open", 60, 5), 100);
        String returned = finished("the rest was returned", 60, 9);
        issue(returned, 100);
        STOCK.add(new Object[] {"f1", "STAFF", "WAREHOUSE", "wh", returned, 40, START - 8 * DAY, "{}"});
        String unused = named("received 50 and gave none", "R-LOAD-02");
        move(unused, 50, "ACCEPTED", START - 9 * DAY);

        // Warehouse count: more than 5% and more than 10 packs away from the records
        COUNTS.put("e2", 949); // of 1,000, in an area with enough visits
        COUNTS.put("f1", 950);

        // Coverage: the round began yesterday, so 40% of the target is expected. More than 20% of that has to be missing.
        cover("e1", 158, "R-SKIP-01"); // 158 of 200 expected
        cover("e2", 160, "R-COUNT-01");
        cover("e3", 0, "R-SKIP-01");
        EXPECTED.put("d1/b1/f1/", List.of());
    }

    /** More than one result for a child in one cycle. The later worker gets one flag for both, a single redose does not count. */
    private static void plantRepeats() {
        EXPECTED.put("30 records of 15 children", List.of("R-DUP-01")); // 15 repeats, and still not a fast burst
        long at = START + 15 * HOUR;
        String first = worker("gave a dose that another worker repeated"), second = worker("repeated another worker's dose", "R-DUP-01");
        task(first, "f1", "two-workers", GIVEN, at, at + HOUR, "1", 1);
        task(second, "f1", "two-workers", GIVEN, at + HOUR, at + 2 * HOUR, "1", 1);
        String absent = worker("absent, then given", "R-DUP-01");
        task(absent, "f1", "absent-first", "BENEFICIARY_ABSENT", at, at + HOUR, "1", 0);
        task(absent, "f1", "absent-first", GIVEN, at + HOUR, at + 2 * HOUR, "1", 1);
        task(first, "f1", "both-strengths", GIVEN, at, at + HOUR, "1", 1);
        task(yesterday(OTHER_STRENGTH, "f1", "R-STRENGTH-01"), "f1", "both-strengths", GIVEN, at + HOUR, at + 2 * HOUR, "1", 1);
        String redose = worker("one redose after a dose");
        task(redose, "f1", "redose", GIVEN, at, at + HOUR, "1", 1);
        task(redose, "f1", "redose", "VISITED", at + HOUR, at + 2 * HOUR, "1", 1);
    }

    /** What only the check for repeats reads. */
    private static void plantRepeatTables() {
        JdbcClient.create(postgres.getTemplateDatabase()).sql("""
                ALTER TABLE aa.individual ADD COLUMN givenname text, ADD COLUMN familyname text, ADD COLUMN gender text, ADD COLUMN isdeleted boolean;
                ALTER TABLE aa.household_member ADD COLUMN isheadofhousehold boolean;
                CREATE TABLE aa.product_variant (id text, sku text, variation text);
                INSERT INTO aa.product_variant VALUES ('P1', 'SPAQ-1', '3 to 11 months'), ('P2', 'SPAQ-2', '12 to 59 months')""").update();
    }

    private static String named(String name, String... rules) {
        assertThat(EXPECTED.put(name, List.of(rules))).isNull();
        return name;
    }

    /** Ten deliveries yesterday and ten today, one every half hour, with exactly the stock for them. */
    private static String worker(String name, String... rules) {
        named(name, rules);
        for (int i = 0; i < 20; i++) one(name, START - (i < 10 ? DAY : 0) + 8 * HOUR + i % 10 * 30 * MINUTE);
        return name;
    }

    private static String yesterday(String name, String area, String... rules) {
        named(name, rules);
        for (int i = 0; i < 10; i++) {
            long at = START - DAY + 8 * HOUR + i * 30 * MINUTE;
            task(name, area, name + i, GIVEN, at, at + HOUR, "1", 1);
        }
        return name;
    }

    private static void one(String worker, long at) {
        task(worker, "f1", worker + at, GIVEN, at, at + HOUR, "1", 1);
    }

    private static void burst(String worker, int count, long apart) {
        for (int i = 0; i < count; i++) one(worker, START + 16 * HOUR + i * apart);
    }

    /** Ages changed before the dose: more than 4. The children got P1 four weeks ago, which is for 3 to 11 months. */
    private static void plantAgeChanges() {
        String older = worker("made 5 children older just before the dose", "R-AGE-01"), colleague = worker("someone else made 5 children older");
        edited(older, 5, 24, MINUTE, older);
        edited(colleague, 5, 24, MINUTE, older);
        String fourOlder = worker("made only 4 children older"), early = worker("made 5 children older 11 minutes before the dose");
        edited(fourOlder, 4, 24, MINUTE, fourOlder);
        edited(early, 5, 24, 11 * MINUTE, early);
        String corrected = worker("changed 5 birth dates inside the range");
        edited(corrected, 5, 9, MINUTE, corrected);
    }

    /** Children who are this many months old after this person edited them, with a dose four weeks ago and one today. */
    private static void edited(String worker, int count, int months, long beforeDose, String editor) {
        for (int i = 0; i < count; i++) {
            long at = START + 14 * HOUR + i * 5 * MINUTE;
            one(worker, at);
            task(worker, "f1", worker + at, GIVEN, at - 28 * DAY, at - 28 * DAY + HOUR, "1", 1);
            EDITED.add(new Object[] {worker + at, LocalDate.of(2026, 1, 15).minusMonths(months), START - 60 * DAY, at - beforeDose, editor});
        }
    }

    /** One delivery today that used this many packs. */
    private static String gave(String name, int packs, String... rules) {
        task(named(name, rules), "f1", name, GIVEN, START + 9 * HOUR, START + 10 * HOUR, "1", packs);
        return name;
    }

    private static String finished(String name, int packs, int daysAgo, String... rules) {
        long at = START - daysAgo * DAY + 9 * HOUR;
        task(named(name, rules), "f1", name, GIVEN, at, at + HOUR, "1", packs);
        return name;
    }

    private static void cover(String area, int visited, String... rules) {
        EXPECTED.put("d1/b3/" + area + "/", List.of(rules));
        String worker = "covers " + area;
        for (int i = 0; i < visited; i++) {
            long at = START + 7 * HOUR + i * 3 * MINUTE;
            task(worker, area, area + i, "BENEFICIARY_ABSENT", at, at + HOUR, "1", 0);
        }
    }

    /** Homes at one spot, and others 110 metres apart, five minutes from one to the next. */
    private static void homes(String worker, int atSpot, int elsewhere) {
        for (int i = 0; i < atSpot + elsewhere; i++) {
            long at = START + 13 * HOUR + i * 5 * MINUTE;
            one(worker, at);
            PLACES.add(new Object[] {worker + at, i < atSpot ? 10.5 + i * 0.000001 : 11 + i * 0.001});
        }
    }

    /** A phone that gives the very same position for 21 homes. */
    private static void stuck(String worker, long apart) {
        for (int i = 0; i < 21; i++) {
            long at = START + 13 * HOUR + i * apart;
            one(worker, at);
            PLACES.add(new Object[] {worker + at, 10.5});
        }
    }

    /** Where each home is, and area h1 for the school day. */
    private static void plantPlaces(JdbcTemplate db) {
        db.execute("""
                CREATE TABLE aa.address (id text, latitude double precision, longitude double precision);
                CREATE TABLE aa.household_member (householdclientreferenceid text, individualclientreferenceid text, isdeleted boolean);
                CREATE TABLE aa.household (clientreferenceid text, addressid text, clientcreatedby text, clientcreatedtime bigint);
                CREATE TABLE IF NOT EXISTS aa.project_beneficiary (clientreferenceid text, beneficiaryclientreferenceid text);
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'h1', 'c|s1|d1|b4');
                INSERT INTO aa.project VALUES ('h1', 'aa', 'root.h1', '{}');
                INSERT INTO aa.project_address VALUES ('h1', 'h1');
                UPDATE aa.project_task SET addressid = projectbeneficiaryclientreferenceid;
                INSERT INTO aa.project_beneficiary
                SELECT DISTINCT projectbeneficiaryclientreferenceid, projectbeneficiaryclientreferenceid FROM aa.project_task""");
        db.batchUpdate("INSERT INTO aa.address VALUES (?, ?, 7.5)", PLACES);
        db.update("INSERT INTO aa.address VALUES ('spot', 10.50001, 7.50001)");
        for (Object[] home : HOMES) { // every home this worker visited, registered at the spot yesterday by the second name
            db.update("INSERT INTO aa.household_member SELECT DISTINCT 'home of ' || projectbeneficiaryclientreferenceid,"
                    + " projectbeneficiaryclientreferenceid, false FROM aa.project_task WHERE clientcreatedby = ?", home[0]);
            db.update("INSERT INTO aa.household SELECT DISTINCT 'home of ' || projectbeneficiaryclientreferenceid, 'spot', ?, ?::bigint"
                    + " FROM aa.project_task WHERE clientcreatedby = ?", home[1], START - DAY, home[0]);
        }
    }

    private static void task(String worker, String area, String child, String status, long phone, long server, String dose, int packs) {
        String id = "t" + TASKS.size();
        TASKS.add(new Object[] {id, area, status, worker, child, phone, server,
                "{\"fields\": [{\"key\": \"cycleIndex\", \"value\": \"1\"}, {\"key\": \"doseIndex\", \"value\": \"" + dose + "\"}]}"});
        if (packs > 0) PACKS.add(new Object[] {id, packs, server, worker});
    }

    private static void issue(String worker, int packs) {
        move(worker, packs, "ACCEPTED", START - 20 * DAY);
    }

    private static void move(String worker, int packs, String status, long at) {
        STOCK.add(new Object[] {"f1", "WAREHOUSE", "STAFF", worker, "wh", packs, at, "{\"fields\": [{\"key\": \"status\", \"value\": \"" + status + "\"}]}"});
    }

    private static String ref(String worker) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest((worker + SALT).getBytes(StandardCharsets.UTF_8));
            return "W-" + HexFormat.of().withUpperCase().formatHex(hash).substring(0, 10);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The parts of HCM's schema the engine reads, with the same names and types. */
    private static void fill() {
        JdbcClient hcm = JdbcClient.create(postgres.getTemplateDatabase());
        hcm.sql("""
                CREATE TABLE boundary_relationship (tenantid text, hierarchytype text, code text, ancestralmaterializedpath text);
                CREATE SCHEMA aa;
                CREATE TABLE aa.eg_cm_campaign_details (tenantid text, campaignnumber text, projectid text, hierarchytype text);
                CREATE TABLE aa.project (id text, tenantid text, projecthierarchy text, additionaldetails jsonb);
                CREATE TABLE aa.project_address (projectid text, boundary text);
                CREATE TABLE aa.project_target (projectid text, beneficiarytype text, targetno bigint, isdeleted boolean);
                CREATE TABLE aa.project_task (id text, tenantid text, projectid text, status text, clientcreatedby text, createdby text,
                    projectbeneficiaryclientreferenceid text, clientcreatedtime bigint, createdtime bigint, additionaldetails jsonb, isdeleted boolean, addressid text);
                CREATE TABLE aa.task_resource (id text, tenantid text, taskid text, productvariantid text, quantity numeric, isdelivered boolean,
                    createdtime bigint, createdby text, isdeleted boolean);
                CREATE TABLE aa.stock (tenantid text, productvariantid text, referenceidtype text, transactiontype text, referenceid text, sendertype text,
                    receivertype text, receiverid text, senderid text, quantity bigint, createdtime bigint, additionaldetails jsonb, isdeleted boolean,
                    lastmodifiedtime bigint, waybillnumber text, clientreferenceid text);
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN'), ('aa', 'CMP-2', 'root2', 'ADMIN');
                CREATE TABLE aa.individual (clientreferenceid text, dateofbirth date, clientcreatedtime bigint, clientlastmodifiedtime bigint,
                    clientlastmodifiedby text);
                INSERT INTO aa.project VALUES ('root', 'aa', NULL, '{"projectType": {"cycles": [{"deliveries": [{"doseCriteria": [
                    {"condition": "3<=ageandage<=11", "ProductVariants": [{"productVariantId": "P1", "quantity": 1}]}]}]}]}}'),
                    ('other', 'aa', 'root2.other', '{}');
                INSERT INTO aa.project_address VALUES ('other', 'f1');
                CREATE TABLE aa.stock_reconciliation_log (tenantid text, referenceidtype text, referenceid text, facilityid text,
                    productvariantid text, calculatedcount int, physicalrecordedcount int, createdtime bigint, isdeleted boolean);
                """).update();
        COUNTS.forEach((area, counted) -> hcm.sql("INSERT INTO aa.stock_reconciliation_log VALUES ('aa', 'PROJECT', ?, 'store', 'P1', 1000, ?, ?, false)")
                .params(area, counted, START + 17 * HOUR).update());
        Map<String, Integer> targets = Map.of("e1", 500, "e2", 500, "e3", 500, "f1", 10, "g1", 10);
        Map<String, String> blocks = Map.of("e", "b3", "f", "b1", "g", "b2");
        targets.forEach((area, target) -> {
            hcm.sql("INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', ?, ?)").params(area, "c|s1|d1|" + blocks.get(area.substring(0, 1))).update();
            hcm.sql("INSERT INTO aa.project VALUES (?, 'aa', ?, '{}')").params(area, "root." + area).update();
            hcm.sql("INSERT INTO aa.project_address VALUES (?, ?)").params(area, area).update();
            hcm.sql("INSERT INTO aa.project_target VALUES (?, 'INDIVIDUAL', ?, false)").params(area, target).update();
        });
        JdbcTemplate db = new JdbcTemplate(postgres.getTemplateDatabase());
        db.batchUpdate("""
                INSERT INTO aa.project_task (id, tenantid, projectid, status, clientcreatedby, projectbeneficiaryclientreferenceid,
                    clientcreatedtime, createdtime, additionaldetails) VALUES (?, 'aa', ?, ?, ?, ?, ?, ?, ?::jsonb)""", TASKS);
        db.update("UPDATE aa.project_task SET createdby = clientcreatedby");
        plantPlaces(db);
        db.batchUpdate("INSERT INTO aa.individual VALUES (?, ?, ?, ?, ?)", EDITED);
        db.batchUpdate("""
                INSERT INTO aa.task_resource (taskid, tenantid, productvariantid, isdelivered, quantity, createdtime, createdby)
                VALUES (?, 'aa', 'P1', true, ?, ?, ?)""", PACKS);
        // The usual cases get exactly the stock they give out, so only the planted stock cases differ.
        List<String> own = STOCK.stream().map(s -> (String) ("STAFF".equals(s[1]) ? s[4] : s[3])).toList();
        PACKS.stream().map(p -> (String) p[3]).distinct().filter(w -> !own.contains(w) && !"never received any".equals(w)).forEach(w ->
                issue(w, PACKS.stream().filter(p -> w.equals(p[3])).mapToInt(p -> (int) p[1]).sum()));
        db.batchUpdate("""
                INSERT INTO aa.stock (tenantid, productvariantid, referenceidtype, transactiontype, referenceid, sendertype, receivertype,
                    receiverid, senderid, quantity, createdtime, additionaldetails)
                VALUES ('aa', 'P1', 'PROJECT', 'DISPATCHED', ?, ?, ?, ?, ?, ?, ?, ?::jsonb)""", STOCK);
        db.update("UPDATE aa.task_resource SET productvariantid = 'P2' WHERE createdby = ?", OTHER_STRENGTH);
        db.update("UPDATE aa.stock SET productvariantid = 'P2' WHERE receiverid = ?", OTHER_STRENGTH);
    }
}
