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
import org.egov.fieldwatch.engine.AgeChangeSource.AgeChange;
import org.egov.fieldwatch.engine.AgeChangeSource.Ages;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * SPAQ1 is for 3 to 11 months, SPAQ2 for 12 to 59. The campaign day is 15 January 2026 and the round before was on 15 December 2025, so
 * a child born on 15 December 2024 was 12 months old then.
 */
class AgeChangeSourceTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final String GIVEN = "ADMINISTRATION_SUCCESS", NOON = "2026-01-15T12:00", BEFORE = "2025-12-15T12:00";
    private static final String CRITERIA = """
            [{"condition": "3<=ageandage<=11", "ProductVariants": [{"productVariantId": "SPAQ1", "quantity": 1}]},
             {"condition": "12 <= age and age < 60", "ProductVariants": [{"productVariantId": "SPAQ2", "quantity": 1}]},
             {"condition": "5<=ageandage<=11", "ProductVariants": [{"productVariantId": "AZM", "quantity": 4}]},
             {"condition": "12<=ageandage<=59and87<=heightandheight<=97", "ProductVariants": [{"productVariantId": "AZM", "quantity": 10}]},
             {"condition": "3<=ageandage<=59", "ProductVariants": [{"productVariantId": "ZINC", "quantity": 1}]},
             {"condition": "MIN(CEIL(memberCount/2), 4)", "ProductVariants": [{"productVariantId": "NET", "quantity": 1}]}]""";
    private static EmbeddedPostgres postgres;
    private static JdbcClient admin;
    private static HcmDatabase hcm;
    private static int records;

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
                CREATE TABLE aa.project_task (id text, tenantid text, projectid text, status text, clientcreatedby text, createdby text,
                    projectbeneficiaryclientreferenceid text, clientcreatedtime bigint, createdtime bigint);
                CREATE TABLE aa.task_resource (taskid text, productvariantid text, quantity numeric, isdeleted boolean);
                CREATE TABLE aa.project_beneficiary (clientreferenceid text, beneficiaryclientreferenceid text);
                CREATE TABLE aa.individual (clientreferenceid text, dateofbirth date, clientcreatedtime bigint, clientlastmodifiedtime bigint,
                    clientlastmodifiedby text);
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'v1', 'c|s1|d1|b1');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN'), ('aa', 'CMP-2', 'root2', 'ADMIN');
                INSERT INTO aa.project VALUES ('v1', 'aa', 'root.v1', '{}'), ('other', 'aa', 'root2.other', '{}');
                INSERT INTO aa.project_address VALUES ('v1', 'v1'), ('other', 'v1');
                """).update();
        admin.sql("INSERT INTO aa.project VALUES ('root', 'aa', NULL, ?::jsonb)").param("{\"projectType\": {\"cycles\": [{\"deliveries\": "
                + "[{\"doseCriteria\": " + CRITERIA + "}, {\"doseCriteria\": " + CRITERIA + "}]}]}}").update();
        var properties = new FieldWatchProperties("made-up-salt-for-tests", ZONE, "aa", "CMP-1", LocalDate.of(2026, 1, 15),
                List.of("three", "four", "five"), List.of(), 0, 0,
                "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        hcm = new HcmDatabase(properties, new CampaignDay(properties, TestSettings.TUNING), TestSettings.TUNING);
    }

    @AfterEach
    void empty() {
        admin.sql("TRUNCATE aa.project_task, aa.task_resource, aa.project_beneficiary, aa.individual").update();
    }

    @AfterAll
    static void stop() throws IOException {
        hcm.close();
        postgres.close();
    }

    private static long ms(String phoneTime) {
        return LocalDateTime.parse(phoneTime).atZone(ZONE).toInstant().toEpochMilli();
    }

    /** One child who got this medicine last month, and whose age worker w1 changed a minute before today's dose. */
    private static String child(String bornNow, String medicineBefore) {
        return child(bornNow, medicineBefore, "2026-01-15T11:59", "w1");
    }

    private static String child(String bornNow, String medicineBefore, String edited, String editor) {
        String child = person(bornNow, edited, editor);
        dose(child, medicineBefore, 1, BEFORE);
        dose(child, "SPAQ1", 1, NOON);
        return child;
    }

    /** A child registered in November. */
    private static String person(String born, String edited, String editor) {
        String child = "child-" + ++records;
        admin.sql("INSERT INTO aa.individual VALUES (?, ?::date, ?, ?, ?)").params(child, born, ms("2025-11-15T12:00"), ms(edited), editor).update();
        admin.sql("INSERT INTO aa.project_beneficiary VALUES (?, ?)").params("b-" + child, child).update();
        return child;
    }

    private static void dose(String child, String medicine, int amount, String phoneTime) {
        dose(child, medicine, amount, phoneTime, GIVEN, "v1");
    }

    /** Every visit also gives zinc, which is for all ages, and vitamins, which have no age in HCM. */
    private static void dose(String child, String medicine, int amount, String phoneTime, String status, String project) {
        String task = "t-" + ++records;
        admin.sql("INSERT INTO aa.task_resource VALUES (?, 'ZINC', 1, false), (?, 'VITAMINS', 1, false)").params(task, task).update();
        admin.sql("INSERT INTO aa.project_task VALUES (?, 'aa', ?, ?, 'w1', 'w1', ?, ?, ?)")
                .params(task, project, status, "b-" + child, ms(phoneTime), ms(phoneTime) + 60_000).update();
        admin.sql("INSERT INTO aa.task_resource VALUES (?, ?, ?, false)").params(task, medicine, amount).update();
    }

    private static List<AgeChange> read(int tolerance) {
        return new AgeChangeSource(hcm, TestSettings.TUNING).changes(10, tolerance);
    }

    @Test
    void findsChildrenMadeYoungerAndOlder() {
        child("2025-08-15", "SPAQ2"); // 4 months last month, but the medicine then was for 12 to 59
        assertThat(read(1)).singleElement().satisfies(c -> {
            assertThat(c.workerRef()).matches("W-[0-9A-F]{10}");
            assertThat(c.areaPath()).isEqualTo("d1/b1/v1/");
            assertThat(c.younger()).isTrue();
            assertThat(c.changedAt()).isEqualTo(Instant.ofEpochMilli(ms("2026-01-15T11:59")));
            assertThat(c.givenAt()).isEqualTo(Instant.ofEpochMilli(ms(NOON)));
            assertThat(c.arrivedAt()).isEqualTo(Instant.ofEpochMilli(ms(NOON) + 60_000));
        });
        child("2023-08-15", "SPAQ1"); // 28 months, but the medicine then was for 3 to 11
        assertThat(read(1)).hasSize(2).filteredOn(AgeChange::younger).hasSize(1);
    }

    @Test
    void anEditThatLeavesTheAgeInItsRangeIsNoChange() {
        child("2025-08-15", "SPAQ1");
        child("2023-08-15", "SPAQ2");
        child("2025-01-15", "SPAQ1"); // 11 months then and 12 now: the child had a birthday
        assertThat(read(0)).isEmpty();
    }

    @Test
    void toleranceForgivesAnEstimatedBirthDate() {
        child("2024-12-15", "SPAQ1"); // 12 months then, one too old
        child("2024-12-16", "SPAQ2"); // 11 months then, one too young
        child("2024-11-15", "SPAQ1"); // 13 months then
        assertThat(read(0)).hasSize(3);
        assertThat(read(1)).hasSize(1);
    }

    @Test
    void otherSettingsAreReadAgainAndTheSameOnesAreNot() {
        AgeChangeSource source = new AgeChangeSource(hcm, TestSettings.TUNING);
        child("2024-12-15", "SPAQ1");
        List<AgeChange> strict = source.changes(10, 0);
        assertThat(strict).hasSize(1);
        assertThat(source.changes(10, 1)).isEmpty();
        assertThat(source.changes(10, 0)).isSameAs(strict);
        source.changes(10, 2); // a second preview pushes out the first one, not the rule that runs
        assertThat(source.changes(10, 0)).isSameAs(strict);
    }

    @Test
    void onlyAnEditByTheSameWorkerJustBeforeTheDoseCounts() {
        child("2025-08-15", "SPAQ2", "2026-01-15T11:50", "w1"); // ten minutes
        assertThat(read(1)).hasSize(1);
        child("2025-08-15", "SPAQ2", "2026-01-15T11:49", "w1");
        child("2025-08-15", "SPAQ2", "2026-01-15T12:01", "w1"); // after the dose
        child("2025-08-15", "SPAQ2", "2026-01-15T11:59", "w2");
        child("2025-08-15", "SPAQ2", "2025-11-15T12:00", "w1"); // registered and never edited
        child(null, "SPAQ2");
        assertThat(read(1)).hasSize(1);
    }

    @Test
    void theEarlierDoseHasToBeKnown() {
        dose(person("2025-08-15", "2026-01-15T11:59", "w1"), "SPAQ2", 1, NOON); // the first dose ever
        child("2025-08-15", "NET"); // given by household size, not by age
        child("2025-08-15", "UNKNOWN");
        String refused = person("2025-08-15", "2026-01-15T11:59", "w1");
        dose(refused, "SPAQ2", 1, BEFORE, "BENEFICIARY_REFUSED", "v1");
        dose(refused, "SPAQ1", 1, NOON);
        assertThat(read(1)).isEmpty();
    }

    @Test
    void puttingTheAgeBackIsNoChange() {
        String wrongLastMonth = child("2025-06-15", "SPAQ2"); // 6 months last month, but got the medicine for 12 to 59
        assertThat(read(1)).hasSize(1);
        dose(wrongLastMonth, "SPAQ1", 1, "2025-11-15T13:00"); // the month before, the medicine did fit
        assertThat(read(1)).isEmpty();
        String alwaysOlder = child("2025-06-15", "SPAQ2");
        dose(alwaysOlder, "SPAQ2", 1, "2025-11-15T13:00");
        assertThat(read(1)).singleElement().extracting(AgeChange::younger).isEqualTo(true);
    }

    @Test
    void aChildCountsOnceAndOnlyForThisCampaignAndDay() {
        String twice = child("2025-08-15", "SPAQ2");
        dose(twice, "SPAQ1", 1, "2026-01-15T12:05");
        dose(twice, "SPAQ1", 1, NOON, "DELIVERED", "v1"); // the take-home tablets
        String elsewhere = person("2025-08-15", "2026-01-15T11:59", "w1");
        dose(elsewhere, "SPAQ2", 1, BEFORE);
        dose(elsewhere, "SPAQ1", 1, NOON, GIVEN, "other");
        child("2025-08-15", "SPAQ2", "2026-01-14T11:59", "w1");
        assertThat(read(1)).singleElement().extracting(AgeChange::givenAt).isEqualTo(Instant.ofEpochMilli(ms(NOON)));
    }

    @Test
    void theEarlierDoseCanBelongToAnotherRegistrationOfTheChild() {
        String child = person("2025-08-15", "2026-01-15T11:59", "w1");
        dose(child, "SPAQ1", 1, NOON);
        admin.sql("INSERT INTO aa.project_beneficiary VALUES ('b-last round', ?)").param(child).update();
        dose("last round", "SPAQ2", 1, BEFORE);
        assertThat(read(1)).singleElement().extracting(AgeChange::younger).isEqualTo(true);
    }

    @Test
    void theAmountShowsTheAgeToo() {
        String grown = person("2024-01-15", "2026-01-15T11:59", "w1"); // 23 months last month
        dose(grown, "AZM", 4, BEFORE); // the amount for a baby
        dose(grown, "AZM", 10, NOON);
        assertThat(read(1)).singleElement().extracting(AgeChange::younger).isEqualTo(false);
        String unnamed = person("2024-01-15", "2026-01-15T11:59", "w1");
        dose(unnamed, "AZM", 7, BEFORE); // an amount HCM does not name: only the medicine's own ages count
        dose(unnamed, "AZM", 10, NOON);
        assertThat(read(1)).hasSize(1);
    }

    @Test
    void readsTheAgeRangesHcmUses() {
        assertThat(AgeChangeSource.parse("P", "1", "3<=ageandage<=11")).isEqualTo(new Ages("P", "1", 3, 11));
        assertThat(AgeChangeSource.parse("P", "1", " 0 < age AND age < 12 ")).isEqualTo(new Ages("P", "1", 1, 11));
        assertThat(AgeChangeSource.parse("P", "1", "12<=ageandage<=59and50<=heightandheight<=53")).isEqualTo(new Ages("P", "1", 12, 59));
        for (String other : new String[] {null, "", "age>=3", "3<=heightandheight<=11", "11<=ageandage<=3", "3<=ageandage<=11 or gender==1",
            "3<=ageandage<=11 and height>50 or age>20"}) {
            assertThat(AgeChangeSource.parse("P", "1", other)).as("%s", other).isNull();
        }
    }
}
