package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.MedicineSource.Ages;
import org.egov.fieldwatch.engine.MedicineSource.WrongAge;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

/** SPAQ1 is for 3 to 11 months, SPAQ2 for 12 to 59. The campaign day is 15 January 2026, so born on 15 January 2025 is 12 months. */
class MedicineSourceTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final String GIVEN = "ADMINISTRATION_SUCCESS", NOON = "2026-01-15T12:00";
    private static final String CRITERIA = """
            [{"condition": "3<=ageandage<=11", "ProductVariants": [{"productVariantId": "SPAQ1", "quantity": 1}]},
             {"condition": "12 <= age and age < 60", "ProductVariants": [{"productVariantId": "SPAQ2", "quantity": 1}]},
             {"condition": "5<=ageandage<=11", "ProductVariants": [{"productVariantId": "AZM", "quantity": 4}]},
             {"condition": "12<=ageandage<=59and87<=heightandheight<=97", "ProductVariants": [{"productVariantId": "AZM", "quantity": 10}]},
             {"condition": "MIN(CEIL(memberCount/2), 4)", "ProductVariants": [{"productVariantId": "NET", "quantity": 1}]}]""";
    private static EmbeddedPostgres postgres;
    private static JdbcClient admin;
    private static HcmDatabase hcm;
    private static int children;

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
                CREATE TABLE aa.individual (clientreferenceid text, dateofbirth date);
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
        hcm = new HcmDatabase(properties, new CampaignDay(properties));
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

    private static String give(String born, String product) {
        return give(born, product, GIVEN, "v1", NOON);
    }

    private static void give(String born, String product, int amount) {
        give(born, product);
        admin.sql("UPDATE aa.task_resource SET quantity = ? WHERE taskid = ?").params(amount, "t-" + children).update();
    }

    /** One child, one record by worker w1. Returns the child. */
    private static String give(String born, String product, String status, String project, String phoneTime) {
        String child = "child-" + ++children;
        admin.sql("INSERT INTO aa.individual VALUES (?, ?::date)").params(child, born).update();
        admin.sql("INSERT INTO aa.project_beneficiary VALUES (?, ?)").params("b-" + child, child).update();
        again(child, product, status, project, phoneTime);
        return child;
    }

    private static void again(String child, String product, String status, String project, String phoneTime) {
        String task = "t-" + ++children;
        long at = LocalDateTime.parse(phoneTime).atZone(ZONE).toInstant().toEpochMilli();
        admin.sql("INSERT INTO aa.project_task VALUES (?, 'aa', ?, ?, 'w1', 'w1', ?, ?, ?)")
                .params(task, project, status, "b-" + child, at, at + 60_000).update();
        admin.sql("INSERT INTO aa.task_resource VALUES (?, ?, 1, false)").params(task, product).update();
    }

    private static List<WrongAge> read(int tolerance) {
        return new MedicineSource(hcm).wrongAges(tolerance);
    }

    @Test
    void findsBabiesWithTheStrongTabletAndOlderChildrenWithTheWeakOne() {
        give("2025-08-15", "SPAQ2"); // 5 months
        give("2024-01-15", "SPAQ1"); // 24 months
        give("2020-01-15", "SPAQ2"); // 72 months
        assertThat(read(0)).hasSize(3).allSatisfy(w -> {
            assertThat(w.workerRef()).matches("W-[0-9A-F]{10}");
            assertThat(w.areaPath()).isEqualTo("d1/b1/v1/");
        });
        assertThat(read(0)).filteredOn(WrongAge::tooYoung).hasSize(1);
    }

    @Test
    void childrenInsideTheRangeAreFine() {
        give("2025-10-15", "SPAQ1"); // 3 months to the day
        give("2025-01-16", "SPAQ1"); // 11 months and 30 days
        give("2025-01-15", "SPAQ2"); // 12 months to the day
        give("2021-01-16", "SPAQ2"); // 59 months and 30 days
        assertThat(read(0)).isEmpty();
    }

    @Test
    void toleranceForgivesAnEstimatedBirthDate() {
        give("2025-01-15", "SPAQ1"); // 12 months, one too old
        give("2025-01-16", "SPAQ2"); // 11 months, one too young
        give("2024-12-15", "SPAQ1"); // 13 months
        assertThat(read(0)).hasSize(3);
        assertThat(read(1)).hasSize(1);
    }

    @Test
    void aChildCountsOnceForAWorkerAndOtherRecordsDoNotCount() {
        String child = give("2025-08-15", "SPAQ2");
        again(child, "SPAQ2", GIVEN, "v1", "2026-01-15T13:00");
        again(child, "SPAQ2", "DELIVERED", "v1", "2026-01-15T13:00"); // the take-home tablets
        give("2025-08-15", "SPAQ2", "BENEFICIARY_REFUSED", "v1", NOON);
        give("2025-08-15", "SPAQ2", GIVEN, "other", NOON); // another campaign
        give("2025-08-15", "SPAQ2", GIVEN, "v1", "2026-01-14T12:00"); // another day
        give(null, "SPAQ2"); // no birth date
        give("2025-08-15", "NET"); // given by household size, not by age
        give("2025-08-15", "UNKNOWN");
        assertThat(read(0)).hasSize(1);
    }

    @Test
    void theAmountHasToFitTheAgeToo() {
        give("2025-08-15", "AZM", 4); // 5 months
        give("2024-01-15", "AZM", 10); // 24 months
        give("2025-08-15", "AZM", 10); // 5 months with the amount for an older child
        assertThat(read(0)).singleElement().satisfies(w -> assertThat(w.tooYoung()).isTrue());
        give("2024-01-15", "AZM", 4); // 24 months with the amount for a baby
        assertThat(read(0)).hasSize(2);
        give("2024-01-15", "AZM", 7); // an amount HCM does not name: only the medicine's own ages count
        give("2025-12-15", "AZM", 7); // 1 month
        assertThat(read(0)).hasSize(3).filteredOn(WrongAge::tooYoung).hasSize(2);
    }

    @Test
    void readsTheAgeRangesHcmUses() {
        assertThat(MedicineSource.parse("P", "1", "3<=ageandage<=11")).isEqualTo(new Ages("P", "1", 3, 11));
        assertThat(MedicineSource.parse("P", "1", " 0 < age AND age < 12 ")).isEqualTo(new Ages("P", "1", 1, 11));
        assertThat(MedicineSource.parse("P", "1", "12<=ageandage<=59and50<=heightandheight<=53")).isEqualTo(new Ages("P", "1", 12, 59));
        for (String other : new String[] {null, "", "age>=3", "3<=heightandheight<=11", "11<=ageandage<=3", "3<=ageandage<=11 or gender==1",
            "3<=ageandage<=11 and height>50 or age>20"}) {
            assertThat(MedicineSource.parse("P", "1", other)).as("%s", other).isNull();
        }
    }
}
