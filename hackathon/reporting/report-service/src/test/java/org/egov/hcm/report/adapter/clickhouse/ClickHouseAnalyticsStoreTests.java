package org.egov.hcm.report.adapter.clickhouse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import org.egov.hcm.report.AnalyticsTestStore;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.AnalyticsStorePort.Caller;
import org.egov.hcm.report.port.AnalyticsStorePort.Lookup;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;

class ClickHouseAnalyticsStoreTests {

    private static final String LEAVES = """
            SELECT level_four_code AS code FROM dm_campaign_hierarchy
            WHERE tenant_id = {tenant_id:String} AND campaign_number = {campaign_number:String}
              AND has({scope_codes:Array(String)}, [level_one_code, level_two_code, level_three_code][{scope_level:UInt8}])
              AND hierarchy_type = 'ADMIN' AND level_four_code != ''
            ORDER BY code""";
    private static final String COUNT_BY_USER = """
            SELECT {user_id:String} AS user, count() AS n FROM dm_campaign_hierarchy
            WHERE tenant_id = {tenant_id:String} AND campaign_number = {context_id:String} AND hierarchy_type = 'ADMIN'""";
    private static final String SCOPED = " WHERE {tenant_id:String} != '' AND {context_id:String} != '' AND notEmpty({scope_codes:Array(String)})";
    private static final ResolvedScope A1 = TestScopes.of("tenant.a", "CTX-A", 3, "BND_DISTRICT_A1");

    private static final ClickHouseAnalyticsStore STORE = AnalyticsTestStore.store(Duration.ofSeconds(10), 5);
    private static final ClickHouseAnalyticsStore DEAD = AnalyticsTestStore.store("127.0.0.1", 9, Duration.ofSeconds(2), 5);

    @AfterAll
    static void close() {
        STORE.close();
        DEAD.close();
    }

    private static List<Object> codes(List<Map<String, Object>> rows) {
        return rows.stream().map(row -> row.get("code")).toList();
    }

    @Test
    void scopedQueryBindsTenantCampaignAndScopeCodes() {
        assertThat(codes(STORE.list(A1, LEAVES, Map.of()))).containsExactly("BND_POST_A1_1", "BND_POST_A1_2");
        assertThat(codes(STORE.list(TestScopes.of("tenant.a", "CTX-A", 1, "BND_COUNTRY_A"), LEAVES, Map.of())))
                .containsExactly("BND_POST_A1_1", "BND_POST_A1_2", "BND_POST_A2_1");
        assertThat(STORE.list(TestScopes.of("tenant.b", "CTX-A", 3, "BND_DISTRICT_A1"), LEAVES, Map.of())).isEmpty();
        assertThat(STORE.list(TestScopes.of("tenant.a", "CTX-B", 3, "BND_DISTRICT_A1"), LEAVES, Map.of())).isEmpty();
    }

    @Test
    void everyQueryIsReadOnlyWhateverTheAccountMayDo() {
        assertThat(codes(STORE.list(A1, LEAVES.replaceFirst("level_\\w+_code AS code", "toString(getSetting('readonly')) AS code"), Map.of())))
                .isNotEmpty().containsOnly("2");
    }

    @Test
    void sqlWithoutScopeParametersIsRefusedBeforeItIsSent() {
        String unscoped = "SELECT level_four_code AS code FROM dm_campaign_hierarchy"
                + " WHERE tenant_id = {tenant_id:String} AND campaign_number = {campaign_number:String}";
        assertThatThrownBy(() -> DEAD.list(A1, unscoped, Map.of()))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("scope_codes");
        assertThatThrownBy(() -> DEAD.stream(A1, unscoped, Map.of(), row -> true))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> DEAD.list(A1, "SELECT 1 AS code" + SCOPED + " -- " + unscoped, Map.of()))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("comment");
        assertThatThrownBy(() -> DEAD.list(A1, LEAVES, Map.of("tenant_id", "tenant.b")))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("bound by the client");
        assertThatThrownBy(() -> DEAD.list(A1, LEAVES, Map.of("campaign_number", "REF-CTX-B")))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("bound by the client");
        assertThatThrownBy(() -> DEAD.list(A1, LEAVES.replace("{campaign_number:String}", "'x'"), Map.of()))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("context_id").hasMessageContaining("campaign_number");
        assertThatThrownBy(() -> DEAD.list(A1, LEAVES, Map.of("extra", "x")))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("not used");
        assertThatThrownBy(() -> DEAD.register(Lookup.CONTEXTS, "SELECT 1 AS n WHERE {user_id:String} != ''"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("tenant_id");
    }

    @Test
    void onlyTheSqlRegisteredForALookupCanRun() {
        try (ClickHouseAnalyticsStore store = AnalyticsTestStore.store(Duration.ofSeconds(10), 5)) {
            Caller caller = new Caller("tenant.a", "u", "CTX-A");
            assertThatThrownBy(() -> store.lookup(Lookup.CONTEXTS, caller, Map.of()))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("not registered");
            store.register(Lookup.CONTEXTS, COUNT_BY_USER);
            store.register(Lookup.CONTEXTS, COUNT_BY_USER);
            assertThatThrownBy(() -> store.register(Lookup.CONTEXTS, COUNT_BY_USER + " AND 1 = 1"))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("already registered");
            assertThat(store.lookup(Lookup.CONTEXTS, caller, Map.of())).hasSize(1);
            assertThatThrownBy(() -> store.lookup(Lookup.BOUNDARY_PATHS, caller, Map.of()))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("not registered");
        }
    }

    @Test
    void allowListedLookupBindsTenantUserAndContext() {
        STORE.register(Lookup.BOUNDARY_PATHS, COUNT_BY_USER);
        List<Map<String, Object>> rows = STORE.lookup(Lookup.BOUNDARY_PATHS,
                new Caller("tenant.a", "00000000-0000-4000-8000-000000000001", "REF-CTX-A"), Map.of());
        assertThat(rows).singleElement().satisfies(row -> {
            assertThat(row.get("user")).isEqualTo("00000000-0000-4000-8000-000000000001");
            assertThat(((Number) row.get("n")).longValue()).isEqualTo(4);
        });
    }

    @Test
    void injectionStringStaysAValue() {
        String injection = "BND_POST_A1_1' OR '1'='1";
        String sql = LEAVES.replace("ORDER BY", "AND level_four_code = {code:String} ORDER BY");
        assertThat(STORE.list(A1, sql, Map.of("code", injection))).isEmpty();
        assertThat(STORE.list(TestScopes.of("tenant.a", "CTX-A", 3, "x') OR 1=1 OR ('"), LEAVES, Map.of())).isEmpty();
        assertThat(STORE.list(A1, "SELECT {v:String} AS code" + SCOPED, Map.of("v", injection)))
                .singleElement().satisfies(row -> assertThat(row.get("code")).isEqualTo(injection));
    }

    @Test
    void unreachableStoreAnswersAnalyticsUnavailable() {
        assertThatThrownBy(() -> DEAD.list(A1, LEAVES, Map.of()))
                .isInstanceOfSatisfying(ReportException.class,
                        e -> assertThat(e.code()).isEqualTo(ErrorCode.ANALYTICS_UNAVAILABLE));
    }

    @Test
    void slowQueryAnswersAnalyticsUnavailable() {
        try (ClickHouseAnalyticsStore slow = AnalyticsTestStore.store(Duration.ofSeconds(1), 5)) {
            assertThatThrownBy(() -> slow.list(A1,
                    "SELECT count() AS n FROM numbers(40)" + SCOPED + " AND sleepEachRow(0.1) = 0 SETTINGS max_block_size = 1",
                    Map.of()))
                    .isInstanceOfSatisfying(ReportException.class,
                            e -> assertThat(e.code()).isEqualTo(ErrorCode.ANALYTICS_UNAVAILABLE));
        }
    }

    @Test
    void aQueryAboveTheCapWaitsThenAnswersUnavailableAndEverySlotIsGivenBack() {
        try (ClickHouseAnalyticsStore store = AnalyticsTestStore.oneAtATime(Duration.ofMillis(200))) {
            assertThatThrownBy(() -> store.stream(A1, LEAVES, Map.of(), row -> !store.list(A1, LEAVES, Map.of()).isEmpty()))
                    .isInstanceOfSatisfying(ReportException.class,
                            e -> assertThat(e.code()).isEqualTo(ErrorCode.ANALYTICS_UNAVAILABLE));
            assertThatThrownBy(() -> store.list(A1, "SELECT missing_column AS code" + SCOPED, Map.of()))
                    .isInstanceOf(IllegalStateException.class);
            assertThatThrownBy(() -> store.stream(A1, LEAVES, Map.of(), row -> {
                throw new IllegalArgumentException("caller");
            })).isInstanceOf(IllegalArgumentException.class);
            assertThat(store.stream(A1, LEAVES, Map.of(), row -> false)).isEqualTo(1);
            assertThat(store.list(A1, LEAVES, Map.of())).hasSize(2);
        }
    }

    @Test
    void serverErrorOtherThanAvailabilityIsAnInternalError() {
        assertThatThrownBy(() -> STORE.list(A1, "SELECT missing_column AS code FROM dm_campaign_hierarchy" + SCOPED, Map.of()))
                .isInstanceOf(IllegalStateException.class).hasMessageNotContaining("missing_column");
    }

    @Test
    void rowsAreStreamedAndTheCallerCanStopEarly() {
        AtomicLong seen = new AtomicLong();
        long started = System.nanoTime();
        long read = STORE.stream(A1, "SELECT number FROM numbers(10000000000)" + SCOPED, Map.of(),
                row -> seen.incrementAndGet() < 1000);
        assertThat(read).isEqualTo(1000);
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(20));
    }

    @Test
    void smallResultAboveTheConfiguredRowsIsRefused() {
        List<Object> five = new ArrayList<>(codes(STORE.list(A1, "SELECT number AS code FROM numbers(5)" + SCOPED, Map.of())));
        assertThat(five).hasSize(5);
        assertThatThrownBy(() -> STORE.list(A1, "SELECT number AS code FROM numbers(6)" + SCOPED, Map.of()))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("max-result-rows");
    }
}
