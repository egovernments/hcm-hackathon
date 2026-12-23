package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import org.egov.fieldwatch.TestSettings;
import org.egov.fieldwatch.checks.Visit;
import org.egov.fieldwatch.checks.Visit.Medicine;
import org.egov.fieldwatch.checks.Visit.Result;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/** A small copy of HCM's tables with made-up rows. */
class VisitSourceTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final String GIVEN = "ADMINISTRATION_SUCCESS";
    private static EmbeddedPostgres postgres;
    private static JdbcClient admin;
    private static HcmDatabase hcm;
    private int id;

    @BeforeAll
    static void start() throws IOException {
        postgres = EmbeddedPostgres.start();
        admin = JdbcClient.create(postgres.getPostgresDatabase());
        admin.sql("""
                CREATE TABLE boundary_relationship (tenantid text, hierarchytype text, code text, ancestralmaterializedpath text);
                CREATE SCHEMA aa;
                CREATE TABLE aa.eg_cm_campaign_details (tenantid text, campaignnumber text, projectid text, hierarchytype text);
                CREATE TABLE aa.project (id text, tenantid text, projecthierarchy text);
                CREATE TABLE aa.project_address (projectid text, boundary text);
                CREATE TABLE aa.project_task (id text, tenantid text, projectid text, status text, clientcreatedby text,
                    projectbeneficiaryclientreferenceid text, clientcreatedtime bigint, createdtime bigint, additionaldetails jsonb);
                CREATE TABLE aa.task_resource (taskid text, productvariantid text);
                CREATE TABLE aa.project_beneficiary (clientreferenceid text, beneficiaryclientreferenceid text);
                CREATE TABLE aa.individual (clientreferenceid text, givenname text, familyname text, gender text, dateofbirth date, isdeleted boolean);
                CREATE TABLE aa.household_member (householdclientreferenceid text, individualclientreferenceid text, isdeleted boolean, isheadofhousehold boolean);
                CREATE TABLE aa.product_variant (id text, sku text, variation text);
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'v1', 'c|s1|d1|b1');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN');
                INSERT INTO aa.project VALUES ('village', 'aa', 'root.village'), ('next', 'aa', 'root.next'), ('elsewhere', 'aa', 'root2.elsewhere');
                INSERT INTO aa.project_address VALUES ('village', 'v1'), ('next', 'v1'), ('elsewhere', 'v1');
                INSERT INTO aa.product_variant VALUES ('P1', 'SPAQ 1', '75mg'), ('P2', 'Spaq 2', '150mg'), ('P3', 'AZM', NULL);
                """).update();
        var properties = new FieldWatchProperties("test-salt-0123456789", ZONE, "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0,
                "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        hcm = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
    }

    @AfterAll
    static void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    @BeforeEach
    void empty() {
        admin.sql("TRUNCATE aa.project_task, aa.task_resource, aa.project_beneficiary, aa.individual, aa.household_member").update();
    }

    static Instant at(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant();
    }

    void task(String worker, String child, String project, String status, String time, String details, String... products) {
        String task = "t" + id++;
        admin.sql("INSERT INTO aa.project_task VALUES (?, 'aa', ?, ?, ?, ?, ?, ?, ?::jsonb)")
                .params(Arrays.asList(task, project, status, worker, child, at(time).toEpochMilli(),
                        at(time).plusSeconds(60).toEpochMilli(), details)).update();
        for (String p : products) admin.sql("INSERT INTO aa.task_resource VALUES (?, ?)").params(task, p).update();
    }

    void given(String worker, String child, String time, String... products) {
        task(worker, child, "village", GIVEN, time, dose("01", "02"), products);
    }

    static String dose(String round, String dose) {
        return "{\"fields\":[{\"key\":\"CycleIndex\",\"value\":\"%s\"},{\"key\":\"doseIndex\",\"value\":\"%s\"}]}".formatted(round, dose);
    }

    static List<Visit> load() {
        return new VisitSource(hcm, TestSettings.TUNING).visits();
    }

    @Test
    void readsRoundDoseMedicineAndHashesTheIds() {
        given("worker-1", "child-1", "2026-01-15T10:00", "P1");
        given("worker-2", "child-1", "2026-01-15T11:00", "P2", "P2");
        List<Visit> visits = load();
        assertThat(visits).hasSize(2);
        assertThat(visits.get(0)).satisfies(v -> {
            assertThat(v.result()).isEqualTo(Result.GIVEN);
            assertThat(v.round()).isEqualTo(1);
            assertThat(v.dose()).isEqualTo(2);
            assertThat(v.areaPath()).isEqualTo("d1/b1/v1/");
            assertThat(v.medicines()).containsExactly(new Medicine("P1", "SPAQ"));
            assertThat(v.workerRef()).matches("W-[0-9A-F]{10}");
            assertThat(v.beneficiaryRef()).matches("B-[0-9A-F]{10}").isEqualTo(visits.get(1).beneficiaryRef());
        });
        assertThat(visits.get(1).medicines()).as("listed twice in one record").containsExactly(new Medicine("P2", "SPAQ"));
    }

    @Test
    void leavesOutChildrenWithOneRecord() {
        given("w", "once", "2026-01-15T10:00", "P1");
        given("w", "both-strengths", "2026-01-15T10:00", "P1", "P2");
        assertThat(load()).singleElement().satisfies(v -> assertThat(v.medicines()).hasSize(2));
    }

    @Test
    void leavesOutTakeHomeTabletsAndOtherCampaigns() {
        given("w", "child", "2026-01-15T10:00", "P1");
        task("w", "child", "village", "DELIVERED", "2026-01-15T10:01", dose("01", "02"), "P1");
        assertThat(load()).isEmpty();
        task("w", "child", "elsewhere", GIVEN, "2026-01-15T10:02", dose("01", "02"), "P1");
        assertThat(load()).hasSize(1);
    }

    @Test
    void readsTwoWeeksBeforeButNotTheNextDay() {
        given("w", "child", "2025-12-31T23:59", "P1");
        given("w", "child", "2026-01-01T00:00", "P1");
        given("w", "child", "2026-01-15T23:59", "P1");
        given("w", "child", "2026-01-16T00:00", "P1");
        assertThat(load()).extracting(Visit::occurredAt).containsExactly(at("2026-01-01T00:00"), at("2026-01-15T23:59"));
    }

    @Test
    void readsRefusedAbsentAndReferredWithoutDetails() {
        task("w", "child", "village", "BENEFICIARY_REFUSED", "2026-01-15T10:00", null);
        task("w", "child", "village", "BENEFICIARY_ABSENT", "2026-01-15T11:00", "{}");
        task("w", "child", "village", "BENEFICIARY_REFERRED", "2026-01-15T12:00", "{\"fields\":null}");
        task("", "child", "village", GIVEN, "2026-01-15T13:00", null, "P1");
        assertThat(load()).extracting(Visit::result).containsExactly(Result.REFUSED, Result.ABSENT, Result.REFERRED);
        assertThat(load()).allSatisfy(v -> {
            assertThat(v.dose()).isNull();
            assertThat(v.medicines()).isEmpty();
        });
    }

    @Test
    void readsADoseMarkedAsGivenAgain() {
        given("w", "child", "2026-01-15T10:00", "P1");
        task("w", "child", "village", GIVEN, "2026-01-15T11:00", "{\"fields\":[{\"key\":\"reAdministered\",\"value\":\"true\"}]}", "P1");
        task("w", "child", "village", GIVEN, "2026-01-15T12:00", "{\"fields\":[{\"key\":\"taskType\",\"value\":\"REDOSE\"}]}", "P1");
        task("w", "child", "village", "VISITED", "2026-01-15T13:00", "{\"fields\":[{\"key\":\"taskType\",\"value\":\"REDOSE\"}]}", "P1");
        task("w", "child", "village", "VISITED", "2026-01-15T14:00", null, "P1"); // as in the real records
        assertThat(load()).extracting(Visit::givenAgain).containsExactly(false, true, true, true, true);
        assertThat(load()).extracting(Visit::result).containsOnly(Result.GIVEN);
    }

    @Test
    void readsARedoseWithoutADoseBeforeItAndChildrenWhoAreNotEligible() {
        task("w", "only-redose", "village", "VISITED", "2026-01-15T10:00", null, "P1");
        task("w", "redose-before", "village", "VISITED", "2026-01-14T10:00", null, "P1");
        task("w", "child", "village", "INELIGIBLE", "2026-01-15T11:00", null);
        task("w", "child", "village", "BENEFICIARY_INELIGIBLE", "2026-01-15T12:00", null);
        assertThat(load()).extracting(Visit::result).containsExactly(Result.GIVEN, Result.NOT_ELIGIBLE, Result.NOT_ELIGIBLE);
    }

    @Test
    void anUnknownProductIsItsOwnMedicine() {
        given("w", "child", "2026-01-15T10:00", "P3");
        given("w", "child", "2026-01-15T11:00", "NOT-IN-THE-LIST");
        assertThat(load()).flatExtracting(Visit::medicines)
                .containsExactly(new Medicine("P3", "P3"), new Medicine("NOT-IN-THE-LIST", "NOT-IN-THE-LIST"));
    }

    void register(String child, String household, String name, String family, String sex, String born) {
        admin.sql("INSERT INTO aa.project_beneficiary VALUES (?, ?)").params(child, "i-" + child).update();
        admin.sql("INSERT INTO aa.individual VALUES (?, ?, ?, ?, ?::date, false)").params("i-" + child, name, family, sex, born).update();
        admin.sql("INSERT INTO aa.household_member VALUES (?, ?, false)").params(household, "i-" + child).update();
    }

    /** Ravi was given a dose the day before; the other child gets one on the campaign day. */
    boolean sameChildAsRavi(String household, String name, String sex, String born) {
        empty();
        register("ravi", "h1", "Ravi", "Musa", "MALE", "2023-05-01");
        register("other", household, name, "Musa", sex, born);
        given("w1", "ravi", "2026-01-14T10:00", "P1");
        given("w2", "other", "2026-01-15T10:00", "P1");
        List<Visit> visits = load();
        if (visits.isEmpty()) return false;
        assertThat(visits).hasSize(2);
        assertThat(visits.get(0).registrationRef()).isNotEqualTo(visits.get(1).registrationRef());
        assertThat(visits.get(0).beneficiaryRef()).matches("C-[0-9A-F]{10}").isEqualTo(visits.get(1).beneficiaryRef());
        return true;
    }

    @Test
    void findsAChildRegisteredTwiceInOneHousehold() {
        for (String name : List.of("Ravi", "RAVI ", "Raavi", "Rave", "Ravvy")) {
            assertThat(sameChildAsRavi("h1", name, "MALE", "2023-05-01")).as(name).isTrue();
        }
    }

    @Test
    void householdSexBirthDateAndNameMustAllMatch() {
        assertThat(sameChildAsRavi("h2", "Ravi", "MALE", "2023-05-01")).as("household").isFalse();
        assertThat(sameChildAsRavi("h1", "Ravi", "FEMALE", "2023-05-01")).as("sex").isFalse();
        assertThat(sameChildAsRavi("h1", "Ravi", "MALE", "2023-06-01")).as("birth date").isFalse();
        for (String name : List.of("Suresh", "Ramesh", "Rani")) {
            assertThat(sameChildAsRavi("h1", name, "MALE", "2023-05-01")).as(name).isFalse();
        }
    }

    @Test
    void aRecordFoundInBothWaysCountsOnce() {
        register("ravi", "h1", "Ravi", "Musa", "MALE", "2023-05-01");
        register("rave", "h1", "Rave", "Musa", "MALE", "2023-05-01");
        given("w1", "ravi", "2026-01-15T10:00", "P1");
        given("w2", "ravi", "2026-01-15T11:00", "P1");
        given("w3", "rave", "2026-01-15T12:00", "P1");
        assertThat(load()).hasSize(3).extracting(Visit::beneficiaryRef).containsOnly(load().get(0).beneficiaryRef());
    }

    void head(String household, String name) {
        admin.sql("INSERT INTO aa.individual VALUES (?, ?, 'Musa', 'MALE', '1990-01-01', false)").params("head-" + household, name).update();
        admin.sql("INSERT INTO aa.household_member VALUES (?, ?, false, true)").params(household, "head-" + household).update();
    }

    /** Sita of h1 got a dose the day before. On the campaign day another worker registers the household again as h2. */
    boolean sameChildAsSita(String head, String name, String sex, String born, String project) {
        empty();
        head("h1", "Kumar");
        head("h2", head);
        register("sita", "h1", "Sita", "Musa", "FEMALE", "2023-05-01");
        register("again", "h2", name, "Musa", sex, born);
        given("w1", "sita", "2026-01-14T10:00", "P1");
        task("w2", "again", project, GIVEN, "2026-01-15T10:00", dose("01", "02"), "P1");
        List<Visit> visits = load();
        if (visits.isEmpty()) return false;
        assertThat(visits).hasSize(2);
        assertThat(visits.get(0).beneficiaryRef()).matches("C-[0-9A-F]{10}").isEqualTo(visits.get(1).beneficiaryRef());
        return true;
    }

    @Test
    void findsAChildRegisteredAgainWithANewHousehold() {
        assertThat(sameChildAsSita("Kumar", "Sita", "FEMALE", "2023-05-01", "village")).as("same names").isTrue();
        assertThat(sameChildAsSita("Kumaar", "Seeta", "FEMALE", "2023-05-01", "village")).as("names that sound alike").isTrue();
    }

    @Test
    void anotherHeadChildOrVillageIsNotTheSameHousehold() {
        assertThat(sameChildAsSita("Suresh", "Sita", "FEMALE", "2023-05-01", "village")).as("head").isFalse();
        assertThat(sameChildAsSita("Kumar", "Rani", "FEMALE", "2023-05-01", "village")).as("child's name").isFalse();
        assertThat(sameChildAsSita("Kumar", "Sita", "MALE", "2023-05-01", "village")).as("sex").isFalse();
        assertThat(sameChildAsSita("Kumar", "Sita", "FEMALE", "2023-06-01", "village")).as("birth date").isFalse();
        assertThat(sameChildAsSita("Kumar", "Sita", "FEMALE", "2023-05-01", "next")).as("village").isFalse();
    }

    @Test
    void aChildTwiceInOneHouseholdAndAgainInAnotherIsOneChild() {
        head("h1", "Kumar");
        head("h2", "Kumar");
        register("sita", "h1", "Sita", "Musa", "FEMALE", "2023-05-01");
        register("seeta", "h1", "Seeta", "Musa", "FEMALE", "2023-05-01");
        register("again", "h2", "Sita", "Musa", "FEMALE", "2023-05-01");
        given("w1", "sita", "2026-01-15T09:00", "P1");
        given("w2", "seeta", "2026-01-15T10:00", "P1");
        given("w3", "again", "2026-01-15T11:00", "P1");
        assertThat(load()).hasSize(3).extracting(Visit::beneficiaryRef).containsOnly(load().get(0).beneficiaryRef());
    }
}
