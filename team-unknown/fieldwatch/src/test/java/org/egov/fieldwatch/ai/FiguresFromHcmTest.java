package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Arrays;
import java.util.List;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.HcmDatabase;
import org.egov.fieldwatch.engine.MadeUpDay;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.simple.JdbcClient;

/** The real figure files on a small made-up HCM database. The campaign day is 15 January. */
class FiguresFromHcmTest {
    private static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    private static final LocalDate DAY = LocalDate.of(2026, 1, 15);
    private static EmbeddedPostgres postgres;
    private static JdbcClient admin;
    private static HcmDatabase hcm;
    private static CampaignDay day;
    private static FieldWatchProperties properties;
    private final FigureCounts counts = mock(FigureCounts.class);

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
                CREATE TABLE aa.project_task (tenantid text, projectid text, status text, clientcreatedby text,
                    projectbeneficiaryclientreferenceid text, clientcreatedtime bigint, createdtime bigint,
                    createdby text GENERATED ALWAYS AS (clientcreatedby) STORED);
                CREATE TABLE aa.stock (tenantid text, quantity bigint, referenceid text, referenceidtype text, transactiontype text, sendertype text,
                    receivertype text, additionaldetails jsonb, createdtime bigint, isdeleted boolean);
                INSERT INTO boundary_relationship VALUES ('aa', 'ADMIN', 'v1', 'c|s1|d1|b1'), ('aa', 'ADMIN', 'v2', 'c|s1|d1|b1');
                INSERT INTO aa.eg_cm_campaign_details VALUES ('aa', 'CMP-1', 'root', 'ADMIN'), ('aa', 'CMP-2', 'root2', 'ADMIN');
                INSERT INTO aa.project VALUES ('root', 'aa', NULL), ('p1', 'aa', 'root.p1'), ('p2', 'aa', 'root.p2'), ('other', 'aa', 'root2.other');
                INSERT INTO aa.project_address VALUES ('p1', 'v1'), ('p2', 'v2'), ('other', 'v1');
                """).update();
        properties = new FieldWatchProperties("made-up-salt-for-tests", ZONE, "aa", "CMP-1", DAY, List.of("three", "four", "five"), List.of(), 0, 0,
                "postgresql://postgres:postgres@localhost:" + postgres.getPort() + "/postgres");
        day = MadeUpDay.day(properties);
        hcm = MadeUpDay.hcm(properties, day);
    }

    @AfterAll
    static void stop() throws IOException {
        MadeUpDay.close(hcm);
        postgres.close();
    }

    @BeforeEach
    void empty() {
        admin.sql("TRUNCATE aa.project_task, aa.stock").update();
    }

    static long at(String local) {
        return LocalDateTime.parse(local).atZone(ZONE).toInstant().toEpochMilli();
    }

    static void visit(String worker, String child, String project, String status, String phoneTime, String serverTime) {
        admin.sql("INSERT INTO aa.project_task VALUES ('aa', ?, ?, ?, ?, ?, ?)").params(project, status, worker, child, at(phoneTime), at(serverTime)).update();
    }

    static void visit(String child, String project, String status) {
        visit("w", child, project, status, "2026-01-15T10:00", "2026-01-15T11:00");
    }

    static void stock(String from, String to, int quantity, String status, String project, String serverTime) {
        admin.sql("INSERT INTO aa.stock VALUES ('aa', ?, ?, 'PROJECT', 'DISPATCHED', ?, ?, ?::jsonb, ?, false)").params(Arrays.asList(quantity, project, from, to,
                status == null ? null : "{\"fields\": [{\"key\": \"status\", \"value\": \"" + status + "\"}]}", at(serverTime))).update();
    }

    static Figures files(String pattern) throws IOException {
        return new Figures(new PathMatchingResourcePatternResolver().getResources(pattern));
    }

    FigureReader reader(Figures figures) {
        return new FigureReader(figures, counts, hcm, day, properties, new ObjectMapper(), settings(1, "", null));
    }

    /** What a file gives for a day, such as "refused d1/b1/v1/ 2". */
    List<String> read(String file, LocalDate date, String until) throws IOException {
        clearInvocations(counts);
        assertThat(reader(files("classpath:figures/" + file)).read("CMP-1", date, at(until))).isTrue();
        ArgumentCaptor<List<FigureReader.Row>> rows = ArgumentCaptor.captor();
        verify(counts).save(eq("CMP-1"), eq(date), any(), rows.capture());
        return rows.getValue().stream().map(r -> r.figure() + " " + r.area() + " " + r.amount()).toList();
    }

    @Test
    void howTheVisitsOfADayEnded() throws IOException {
        visit("a", "p1", "ADMINISTRATION_SUCCESS");
        visit("a", "p1", "ADMINISTRATION_SUCCESS"); // sent twice
        visit("b", "p1", "BENEFICIARY_REFUSED");
        visit("c", "p1", "BENEFICIARY_ABSENT");
        visit("w", "c", "p1", "ADMINISTRATION_SUCCESS", "2026-01-15T15:00", "2026-01-15T16:00"); // at home in the afternoon
        visit("d", "p2", "BENEFICIARY_ABSENT");
        visit("w", "d", "p2", "BENEFICIARY_REFUSED", "2026-01-15T15:00", "2026-01-15T16:00"); // the latest result counts
        visit("e", "p2", "BENEFICIARY_REFERRED");
        visit("f", "p2", "INELIGIBLE");
        visit("g", "p2", "DELIVERED"); // the tablets for the next days, no visit
        visit("a", "p2", "VISITED"); // a second dose for the same child
        visit("h", "other", "BENEFICIARY_REFUSED"); // another campaign
        visit("w", "i", "p1", "BENEFICIARY_REFUSED", "2026-01-14T23:59", "2026-01-15T08:00"); // the day before
        visit("w", "j", "p1", "BENEFICIARY_REFUSED", "2026-01-15T10:00", "2026-01-16T09:00"); // came late
        assertThat(read("visit_results.yaml", DAY, "2026-01-16T00:00")).containsExactlyInAnyOrder("visits d1/b1/v1/ 3", "given d1/b1/v1/ 2", "refused d1/b1/v1/ 1",
                "not_given d1/b1/v1/ 1", "visits d1/b1/v2/ 3", "refused d1/b1/v2/ 1", "referred d1/b1/v2/ 1", "not_eligible d1/b1/v2/ 1", "not_given d1/b1/v2/ 3");
        assertThat(read("visit_results.yaml", DAY, "2026-01-17T00:00")).contains("visits d1/b1/v1/ 4", "refused d1/b1/v1/ 2");
        assertThat(read("visit_results.yaml", DAY.minusDays(1), "2026-01-16T00:00"))
                .containsExactlyInAnyOrder("visits d1/b1/v1/ 1", "refused d1/b1/v1/ 1", "not_given d1/b1/v1/ 1");
    }

    @Test
    void stockBetweenStoresAndWorkers() throws IOException {
        stock("WAREHOUSE", "STAFF", 100, "ACCEPTED", "p1", "2026-01-15T08:00");
        stock("WAREHOUSE", "STAFF", 50, null, "p1", "2026-01-15T09:00"); // older app: no status
        stock("WAREHOUSE", "STAFF", 70, "REJECTED", "p1", "2026-01-15T09:00");
        stock("STAFF", "WAREHOUSE", 12, "IN_TRANSIT", "p2", "2026-01-15T18:00");
        stock("WAREHOUSE", "WAREHOUSE", 900, "ACCEPTED", "p1", "2026-01-15T07:00");
        stock("WAREHOUSE", "STAFF", 80, "ACCEPTED", "other", "2026-01-15T08:00");
        stock("WAREHOUSE", "STAFF", 60, "ACCEPTED", "p1", "2026-01-16T08:00");
        assertThat(read("worker_stock.yaml", DAY, "2026-01-17T00:00")).containsExactlyInAnyOrder("stock_sent d1/b1/v1/ 150", "stock_returned d1/b1/v2/ 12");
    }

    @Test
    void aFailedReadSavesNothing() throws IOException {
        visit("a", "p1", "ADMINISTRATION_SUCCESS");
        FigureReader broken = reader(new Figures(new Resource[] {yaml(FILE.replace("SELECT 'nets'", "SELECT no_such_column"))}));
        assertThat(broken.read("CMP-1", DAY, at("2026-01-17T00:00"))).isFalse();
        verify(counts, never()).save(any(), any(), any(), any());
    }

    private static final String FILE = """
            figures:
              - {code: nets, title: Nets given to families, one: net, many: nets, heading: Nets, meaning: One net}
            sql: SELECT 'nets' AS figure, path AS area, 1 AS amount FROM unnest(:area_paths) AS a(path)
            """;

    private static Resource yaml(String text) {
        return new ByteArrayResource(text.getBytes(StandardCharsets.UTF_8));
    }

    private void readAll(FigureReader reader, int saved) throws InterruptedException {
        reader.read();
        verify(counts, timeout(10_000).times(saved)).save(any(), any(), any(), any());
        Thread.sleep(300); // until the reader has noted it
    }

    /** The engine's clock goes on after the campaign day, but no more records come. */
    @Test
    void aFinishedDayIsReadOnlyOnce() throws Exception {
        CampaignDay finished = MadeUpDay.day(properties);
        MadeUpDay.load(finished, List.of());
        FigureReader reader = new FigureReader(new Figures(new Resource[] {yaml(FILE)}), counts, hcm, finished, properties, new ObjectMapper(), settings(1, "", null));
        readAll(reader, 1);
        readAll(reader, 1);
        readAll(reader, 1);
        reader.stop();
    }

    @Test
    void theEarlierDaysAndTheLastCampaignAreReadOnceFromHcm() throws Exception {
        visit("a", "other", "BENEFICIARY_REFUSED"); // the last campaign ended on the same made-up day
        CampaignDay finished = MadeUpDay.day(properties);
        MadeUpDay.load(finished, List.of());
        FigureReader reader = new FigureReader(files("classpath:figures/visit_results.yaml"), counts, hcm, finished, properties, new ObjectMapper(), settings(3, "CMP-2", DAY));
        when(counts.isSaved(eq("CMP-1"), eq(DAY.minusDays(2)), any())).thenReturn(true);
        readAll(reader, 5);
        for (int ago = 0; ago < 3; ago++) verify(counts, times(ago == 2 ? 0 : 1)).save(eq("CMP-1"), eq(DAY.minusDays(ago)), any(), eq(List.of()));
        ArgumentCaptor<List<FigureReader.Row>> rows = ArgumentCaptor.captor();
        verify(counts).save(eq("CMP-2"), eq(DAY), any(), rows.capture());
        assertThat(rows.getValue()).extracting(FigureReader.Row::figure).containsExactlyInAnyOrder("visits", "refused", "not_given");
        assertThat(rows.getValue()).extracting(FigureReader.Row::area).containsOnly("d1/b1/v1/");
        readAll(reader, 5);
        reader.stop();
    }

    @Test
    void theLastCampaignNeedsItsLastDay() {
        assertThatThrownBy(() -> settings(3, "CMP-2", null)).hasMessageContaining("FIELDWATCH_LAST_CAMPAIGN_DAY");
        assertThatThrownBy(() -> settings(3, "", DAY)).hasMessageContaining("together");
        assertThat(reader(noFigures()).read("NO-SUCH", DAY, 0)).isFalse(); // a wrong number is a failed read and not a campaign without visits
        verify(counts, never()).save(any(), any(), any(), any());
    }

    private static Figures noFigures() {
        try {
            return new Figures(new Resource[0]);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static FigureProperties settings(int days, String lastCampaign, LocalDate lastDay) {
        return new FigureProperties(Duration.ZERO, days, lastCampaign, lastDay);
    }

    @Test
    void aNewNumberNeedsOnlyAFile() throws IOException {
        Figures figures = new Figures(new Resource[] {yaml(FILE)});
        assertThat(figures.names()).containsExactly(new QuestionModel.FigureName("nets", "Nets given to families"));
        assertThat(reader(figures).read("CMP-1", DAY, at("2026-01-17T00:00"))).isTrue();
        ArgumentCaptor<List<FigureReader.Row>> rows = ArgumentCaptor.captor();
        verify(counts).save(eq("CMP-1"), eq(DAY), eq(List.of("nets")), rows.capture());
        assertThat(rows.getValue()).extracting(FigureReader.Row::area).containsExactlyInAnyOrder("d1/b1/v1/", "d1/b1/v2/");
    }

    @Test
    void aFileThatCannotRunIsRefused() throws IOException {
        assertThat(files("classpath:figures/*.yaml").all()).hasSizeGreaterThanOrEqualTo(9);
        for (String[] change : new String[][] {{"code: nets", "code: Nets"}, {"many: nets, ", ""}, {"heading: Nets", "headings: Nets"}, {":area_paths", ":replay_end"},
                {"AS a(path)", "AS a(path); DROP TABLE stock"}, {"meaning: One net", "meaning: One net, words: '('"}, {"meaning: One net", "meaning: One net, by_worker: nets"},
                {"meaning: One net", "meaning: One net, including: {other: x}"}, {FILE, ""}}) {
            assertThatThrownBy(() -> new Figures(new Resource[] {yaml(FILE.replace(change[0], change[1]))})).as(change[1]).hasMessageStartingWith("Figure file");
        }
        assertThatThrownBy(() -> new Figures(new Resource[] {yaml(FILE), yaml(FILE)})).hasMessageContaining("same code");
    }
}
