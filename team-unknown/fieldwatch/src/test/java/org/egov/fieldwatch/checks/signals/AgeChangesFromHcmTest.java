package org.egov.fieldwatch.checks.signals;

import static org.assertj.core.api.Assertions.assertThat;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.egov.fieldwatch.TestSignals;
import org.egov.fieldwatch.checks.Measure;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.engine.HcmDatabase;
import org.egov.fieldwatch.engine.TestHcm;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * SPAQ1 is for 3 to 11 months, SPAQ2 for 12 to 59. The campaign day is 15 January 2026 and the round before was on 15 December 2025, so
 * a child born on 15 December 2024 was 12 months old then.
 */
class AgeChangesFromHcmTest {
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
        hcm = TestHcm.over(postgres);
    }

    @AfterEach
    void empty() {
        admin.sql("TRUNCATE aa.project_task, aa.task_resource, aa.project_beneficiary, aa.individual").update();
    }

    @AfterAll
    static void stop() throws IOException {
        TestHcm.close(hcm);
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

    /** One reading for worker w1, or none. */
    private static List<Reading> read(int tolerance) {
        return TestSignals.readings(TestSignals.on(hcm, "age_changes"), Map.of("tolerance_months", tolerance));
    }

    private static int changed(int tolerance) {
        return read(tolerance).stream().mapToInt(r -> r.metrics().get("children_changed").value().intValue()).sum();
    }

    private static int younger() {
        return read(1).stream().mapToInt(r -> (int) r.evidence().get("changed_to_younger")).sum();
    }

    @Test
    void findsChildrenMadeYoungerAndOlder() {
        child("2025-08-15", "SPAQ2"); // 4 months last month, but the medicine then was for 12 to 59
        assertThat(read(1)).singleElement().satisfies(c -> {
            assertThat(c.workerRef()).matches("W-[0-9A-F]{10}");
            assertThat(c.metrics().get("children_changed").steps()).containsExactly(new Measure.Step(Instant.ofEpochMilli(ms(NOON)), "d1/b1/v1/"));
            assertThat(c.evidence()).containsEntry("changed_to_younger", 1).containsEntry("changed_to_older", 0)
                    .containsEntry("usual_seconds_from_change_to_dose", 60).containsEntry("first_at", Instant.ofEpochMilli(ms("2026-01-15T11:59")).toString());
        });
        child("2023-08-15", "SPAQ1"); // 28 months, but the medicine then was for 3 to 11
        assertThat(changed(1)).isEqualTo(2);
        assertThat(younger()).isEqualTo(1);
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
        assertThat(changed(0)).isEqualTo(3);
        assertThat(changed(1)).isEqualTo(1);
    }

    @Test
    void otherSettingsAreReadAgainAndTheSameOnesAreNot() {
        ConfiguredSignal signal = TestSignals.on(hcm, "age_changes");
        child("2024-12-15", "SPAQ1");
        Map<String, String> strict = rows(signal, 0);
        assertThat(strict.get("changes")).contains("W-");
        assertThat(rows(signal, 1).get("changes")).isEqualTo("[]");
        assertThat(rows(signal, 0)).isSameAs(strict);
        rows(signal, 2); // a second preview pushes out the first one, not the rule that runs
        assertThat(rows(signal, 0)).isSameAs(strict);
    }

    private static Map<String, String> rows(ConfiguredSignal signal, int tolerance) {
        return signal.rows(Map.of("minutes_before", 10, "tolerance_months", tolerance), Instant.EPOCH);
    }

    @Test
    void onlyAnEditByTheSameWorkerJustBeforeTheDoseCounts() {
        child("2025-08-15", "SPAQ2", "2026-01-15T11:50", "w1"); // ten minutes
        assertThat(changed(1)).isEqualTo(1);
        child("2025-08-15", "SPAQ2", "2026-01-15T11:49", "w1");
        child("2025-08-15", "SPAQ2", "2026-01-15T12:01", "w1"); // after the dose
        child("2025-08-15", "SPAQ2", "2026-01-15T11:59", "w2");
        child("2025-08-15", "SPAQ2", "2025-11-15T12:00", "w1"); // registered and never edited
        child(null, "SPAQ2");
        assertThat(changed(1)).isEqualTo(1);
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
        assertThat(changed(1)).isEqualTo(1);
        dose(wrongLastMonth, "SPAQ1", 1, "2025-11-15T13:00"); // the month before, the medicine did fit
        assertThat(read(1)).isEmpty();
        String alwaysOlder = child("2025-06-15", "SPAQ2");
        dose(alwaysOlder, "SPAQ2", 1, "2025-11-15T13:00");
        assertThat(changed(1)).isEqualTo(1);
        assertThat(younger()).isEqualTo(1);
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
        assertThat(read(1)).singleElement().satisfies(r -> assertThat(r.metrics().get("children_changed").steps())
                .containsExactly(new Measure.Step(Instant.ofEpochMilli(ms(NOON)), "d1/b1/v1/")));
    }

    @Test
    void theEarlierDoseCanBelongToAnotherRegistrationOfTheChild() {
        String child = person("2025-08-15", "2026-01-15T11:59", "w1");
        dose(child, "SPAQ1", 1, NOON);
        admin.sql("INSERT INTO aa.project_beneficiary VALUES ('b-last round', ?)").param(child).update();
        dose("last round", "SPAQ2", 1, BEFORE);
        assertThat(changed(1)).isEqualTo(1);
        assertThat(younger()).isEqualTo(1);
    }

    @Test
    void theAmountShowsTheAgeToo() {
        String grown = person("2024-01-15", "2026-01-15T11:59", "w1"); // 23 months last month
        dose(grown, "AZM", 4, BEFORE); // the amount for a baby
        dose(grown, "AZM", 10, NOON);
        assertThat(changed(1)).isEqualTo(1);
        assertThat(younger()).isZero();
        String unnamed = person("2024-01-15", "2026-01-15T11:59", "w1");
        dose(unnamed, "AZM", 7, BEFORE); // an amount HCM does not name: only the medicine's own ages count
        dose(unnamed, "AZM", 10, NOON);
        assertThat(changed(1)).isEqualTo(1);
    }

    /** The ages of one medicine with this condition, as "low-high". Empty when the condition is not understood. */
    private static String ages(String... conditions) {
        String criteria = Arrays.stream(conditions).map(c -> "{\"condition\": " + (c == null ? "null" : "\"" + c + "\"")
                + ", \"ProductVariants\": [{\"productVariantId\": \"P\", \"quantity\": 1}]}").collect(Collectors.joining(","));
        admin.sql("INSERT INTO aa.project VALUES ('ages', 'aa', NULL, ?::jsonb)")
                .param("{\"projectType\": {\"cycles\": [{\"deliveries\": [{\"doseCriteria\": [" + criteria + "]}]}]}}").update();
        admin.sql("UPDATE aa.eg_cm_campaign_details SET projectid = 'ages' WHERE campaignnumber = 'CMP-1'").update();
        try {
            return hcm.rows(TestSignals.file("age_changes").read().get(0).sql(), HcmDatabase.ALL, Map.of()).stream()
                    .map(row -> row.replaceAll(".*\"low\":(\\d+),\"high\":(\\d+).*", "$1-$2")).sorted().collect(Collectors.joining(" "));
        } finally {
            admin.sql("UPDATE aa.eg_cm_campaign_details SET projectid = 'root' WHERE campaignnumber = 'CMP-1'").update();
            admin.sql("DELETE FROM aa.project WHERE id = 'ages'").update();
        }
    }

    @Test
    void readsTheAgeRangesHcmUses() {
        assertThat(ages("3<=ageandage<=11")).isEqualTo("3-11");
        assertThat(ages(" 0 < age AND age < 12 ")).isEqualTo("1-11");
        assertThat(ages("12<=ageandage<=59and50<=heightandheight<=53")).isEqualTo("12-59");
        assertThat(ages("3<=ageandage<=11", "12<=ageandage<=59")).isEqualTo("12-59 3-11");
        for (String other : new String[] {null, "", "age>=3", "3<=heightandheight<=11", "11<=ageandage<=3", "3<=ageandage<=11 or gender==1",
            "3<=ageandage<=11 and height>50 or age>20"}) {
            assertThat(ages(other)).as("%s", other).isEmpty();
            assertThat(ages("3<=ageandage<=11", other)).as("one more condition: %s", other).isEmpty();
        }
    }
}
