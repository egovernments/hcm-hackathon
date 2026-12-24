package org.egov.hcm.report.core.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.egov.hcm.report.core.query.QueryFixture.BUILDER;
import static org.egov.hcm.report.core.query.QueryFixture.DISTRICT_A1;
import static org.egov.hcm.report.core.query.QueryFixture.DISTRICT_A2;
import static org.egov.hcm.report.core.query.QueryFixture.NATIONAL;
import static org.egov.hcm.report.core.query.QueryFixture.count;
import static org.egov.hcm.report.core.query.QueryFixture.resolve;
import static org.egov.hcm.report.core.query.QueryFixture.rows;
import static org.egov.hcm.report.core.query.QueryFixture.run;
import static org.egov.hcm.report.core.query.QueryFixture.scope;
import static org.egov.hcm.report.core.query.QueryFixture.spec;
import static org.egov.hcm.report.core.query.QueryFixture.values;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnSource;
import org.egov.hcm.report.core.config.TemplateCatalog.PersonalData;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.SpecColumn;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.Test;

class ListQueryTests {

    static Map<String, Object> beneficiaries(Object... more) {
        Object[] pairs = new Object[4 + more.length];
        pairs[0] = "templateCode";
        pairs[1] = "BENEFICIARY_LIST";
        pairs[2] = "sheets";
        pairs[3] = List.of(Map.of("key", "data", "columns",
                List.of("boundary", "beneficiary_id", "cycle", "beneficiary_name", "household_head_name")));
        System.arraycopy(more, 0, pairs, 4, more.length);
        return spec(pairs);
    }

    @Test
    void rowsAreOnlyThoseInsideTheScopeOfEachUser() {
        assertThat(values(rows(NATIONAL, beneficiaries()), "beneficiary_id"))
                .containsExactly("BEN-1", "BEN-1", "BEN-2", "BEN-3", "BEN-4");
        assertThat(values(rows(DISTRICT_A1, beneficiaries()), "beneficiary_id")).containsExactly("BEN-1", "BEN-1", "BEN-2");
        assertThat(values(rows(DISTRICT_A2, beneficiaries()), "beneficiary_id")).containsExactly("BEN-3");
        assertThat(count(NATIONAL, beneficiaries())).isEqualTo(5);
        assertThat(count(DISTRICT_A1, beneficiaries())).isEqualTo(3);
    }

    @Test
    void boundaryRepeatsFromTheScopeLevelDownAndNamesAreLookedUpInTheTenant() {
        Map<String, Object> first = rows(DISTRICT_A1, beneficiaries()).getFirst();
        assertThat(first).containsKeys("boundary@DISTRICT", "boundary@ADMINISTRATIVE_POST", "boundary@VILLAGE")
                .doesNotContainKey("boundary@COUNTRY");
        assertThat(first.get("boundary@DISTRICT")).isEqualTo("BND_DISTRICT_A1");
        assertThat(first.get("beneficiary_name")).isEqualTo("Synthetic Child Latest");
        assertThat(first.get("household_head_name")).isEqualTo("Synthetic Head");
        assertThat(rows(NATIONAL, beneficiaries()).getFirst()).containsKey("boundary@COUNTRY");
    }

    @Test
    void boundaryCodesNarrowTheRows() {
        assertThat(values(rows(NATIONAL, beneficiaries("boundaryCodes", List.of("BND_DISTRICT_A2"))), "beneficiary_id"))
                .containsExactly("BEN-3");
    }

    @Test
    void dateAndCycleFiltersAreApplied() {
        assertThat(values(rows(NATIONAL, beneficiaries("filters", Map.of("cycle", Map.of("values", List.of(2))))), "beneficiary_id"))
                .containsExactly("BEN-1");
        assertThat(values(rows(NATIONAL, beneficiaries("filters",
                Map.of("date_range", Map.of("from", "2026-03-02", "to", "2026-03-03")))), "beneficiary_id"))
                .containsExactly("BEN-1", "BEN-2", "BEN-3");
        assertThat(values(rows(NATIONAL, beneficiaries("filters",
                Map.of("administration_status", Map.of("values", List.of("BENEFICIARY_REFUSED"))))), "beneficiary_id"))
                .containsExactly("BEN-2");
    }

    @Test
    void aFilterOnAFlagColumnTakesItsListedValues() {
        ResolvedScope scope = scope("NATIONAL_SUPERVISOR", "CTX-B", 1, "BND_COUNTRY_A");
        for (String template : List.of("HOUSEHOLD_LIST", "ITN_HOUSEHOLD_DELIVERY_STATUS")) {
            Map<String, Object> all = spec("templateCode", template);
            Map<String, Object> delivered = spec("templateCode", template, "filters", Map.of("delivery_status", Map.of("values", List.of("DELIVERED"))));
            Map<String, Object> not = spec("templateCode", template, "filters", Map.of("delivery_status", Map.of("values", List.of("NOT_DELIVERED"))));
            assertThat(rows(scope, all)).as(template).hasSize(4);
            assertThat(rows(scope, delivered)).as(template).hasSize(2);
            assertThat(rows(scope, not)).as(template).hasSize(2);
            assertThat(List.of(count(scope, all), count(scope, delivered), count(scope, not))).as(template).containsExactly(4L, 2L, 2L);
            ResolvedSpec resolved = resolve(scope, delivered);
            Query query = BUILDER.rows(resolved, resolved.sheets().getFirst(), null);
            assertThat(query.sql()).doesNotContain("DELIVERED");
            assertThat(query.params()).containsValue("DELIVERED").containsValue("NOT_DELIVERED");
        }
        assertThat(values(rows(scope, spec("templateCode", "ITN_HOUSEHOLD_DELIVERY_STATUS", "filters",
                Map.of("delivery_status", Map.of("values", List.of("NOT_DELIVERED"))))), "bednet_delivered")).containsOnly(false);
        assertThatThrownBy(() -> resolve(scope, spec("templateCode", "HOUSEHOLD_LIST", "filters",
                Map.of("delivery_status", Map.of("values", List.of("DELIVERED", "NOT_DELIVERED"))))))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.description()).contains("takes one value"));
    }

    @Test
    void theStockTransactionFilterFindsWhatEachValueMeans() {
        assertThat(moves(NATIONAL, "RETURNED")).isEqualTo(Map.of("RETURNED/ACCEPTED", 2L));
        assertThat(moves(NATIONAL, "RECEIVED")).isEqualTo(Map.of("ISSUED/ACCEPTED", 8L));
        assertThat(moves(NATIONAL, "DISPATCHED")).isEqualTo(Map.of("ISSUED/ACCEPTED", 6L, "ISSUED/REJECTED", 1L, "ISSUED/IN_TRANSIT", 1L));
        assertThat(moves(NATIONAL, "LOSS")).isEqualTo(Map.of("ISSUED/ACCEPTED", 2L));
        assertThat(moves(NATIONAL, "DAMAGED")).isEmpty();
    }

    @Test
    void theStockTransactionFilterReadsOlderRecordsByTheirReason() {
        ResolvedScope older = QueryFixture.scope("NATIONAL_SUPERVISOR", "CTX-OLD", 1, "BND_COUNTRY_A");
        assertThat(quantities(older, "RECEIVED")).containsExactlyInAnyOrder(100L, 35L);
        assertThat(quantities(older, "DISPATCHED")).containsExactly(40L);
        assertThat(quantities(older, "RETURNED")).containsExactly(5L);
        assertThat(quantities(older, "LOSS")).containsExactly(3L);
        assertThat(quantities(older, "DAMAGED")).containsExactly(2L);
    }

    private static Map<String, Long> moves(ResolvedScope scope, String value) {
        List<Map<String, Object>> rows = rows(scope, stock(value));
        assertThat(count(scope, stock(value))).isEqualTo(rows.size());
        return rows.stream().collect(Collectors.groupingBy(r -> r.get("transaction_type") + "/" + r.get("status"), Collectors.counting()));
    }

    private static List<Long> quantities(ResolvedScope scope, String value) {
        return values(rows(scope, stock(value)), "quantity").stream().map(q -> ((Number) q).longValue()).toList();
    }

    private static Map<String, Object> stock(String value) {
        return spec("templateCode", "STOCK_MOVEMENTS", "filters", Map.of("transaction_type", Map.of("values", List.of(value))));
    }

    @Test
    void sortIsAppliedAndTheOrderIsTotalSoPartsAreStable() {
        Map<String, Object> byCycle = spec("templateCode", "BENEFICIARY_LIST", "sheets", List.of(Map.of("key", "data",
                "columns", List.of("beneficiary_id", "cycle"), "sort", List.of(Map.of("key", "cycle", "dir", "desc")))));
        List<Map<String, Object>> all = rows(NATIONAL, byCycle);
        assertThat(values(all, "cycle").getFirst()).isEqualTo((short) 2);
        ResolvedSpec spec = resolve(NATIONAL, byCycle);
        List<Map<String, Object>> part = run(spec, BUILDER.rows(spec, spec.sheets().getFirst(), new QueryBuilder.Window(1, 2)));
        assertThat(part).containsExactlyElementsOf(all.subList(1, 3));
    }

    @Test
    void theTieBreakerNeverOrdersByPersonalDataTheRoleSeesMasked() {
        Map<String, Object> named = spec("templateCode", "BENEFICIARY_LIST", "sheets", List.of(Map.of("key", "data",
                "columns", List.of("beneficiary_name", "username", "cycle"))));
        ResolvedSpec spec = resolve(NATIONAL, named);
        Query query = BUILDER.rows(spec, spec.sheets().getFirst(), null);
        String order = query.sql().substring(query.sql().indexOf("ORDER BY"));
        assertThat(order).doesNotContain("_c1 ", "_c2 ").contains("_c3 ASC", "cityHash64(toString(tuple(_c1, _c2)))");
        List<Map<String, Object>> all = run(spec, query);
        List<Map<String, Object>> paged = new java.util.ArrayList<>();
        for (long offset = 0; offset < all.size(); offset += 2) {
            paged.addAll(run(spec, BUILDER.rows(spec, spec.sheets().getFirst(), new QueryBuilder.Window(offset, 2))));
        }
        assertThat(paged).containsExactlyElementsOf(all);
        ResolvedSpec allowed = resolve(DISTRICT_A1, named);
        String allowedOrder = BUILDER.rows(allowed, allowed.sheets().getFirst(), null).sql();
        assertThat(allowedOrder.substring(allowedOrder.indexOf("ORDER BY"))).contains("_c1 ASC").doesNotContain("cityHash64");
    }

    @Test
    void householdJoinBindsTenantCampaignAndScopeOnBothSides() {
        Map<String, Object> households = spec("templateCode", "HOUSEHOLD_LIST", "sheets", List.of(Map.of("key", "data",
                "columns", List.of("household_id", "household_head_name", "quantity", "distributor_username"))));
        List<Map<String, Object>> district = rows(DISTRICT_A1, households);
        assertThat(district).hasSize(1);
        assertThat(district.getFirst()).containsEntry("household_id", "HID-1").containsEntry("quantity", 2L)
                .containsEntry("household_head_name", "Synthetic Head");
        List<Map<String, Object>> national = rows(NATIONAL, households);
        assertThat(values(national, "household_id")).containsExactly("HID-1", "HID-1", "HID-2");
        assertThat(values(national, "quantity")).containsExactlyInAnyOrder(2L, 5L, 1L);
        ResolvedSpec spec = resolve(NATIONAL, households);
        String sql = BUILDER.rows(spec, spec.sheets().getFirst(), null).sql();
        assertThat(sql).contains("d.tenant_id = {tenant_id:String}", "d.campaign_number = {campaign_number:String}",
                "r.tenant_id = {tenant_id:String}");
    }

    @Test
    void conditionalPersonalDataReadsItsConditionColumnAndTimestampsUseTheRunTimezone() {
        Map<String, Object> moves = spec("templateCode", "STOCK_TRANSACTIONS", "timezone", "Africa/Lagos", "sheets",
                List.of(Map.of("key", "stock_data", "columns", List.of("created_time", "sender_name", "quantity", "bales",
                        "waybill_quantity"))));
        ResolvedSpec spec = resolve(DISTRICT_A1, moves);
        Query query = BUILDER.rows(spec, spec.sheets().getFirst(), null);
        OutputColumn sender = query.columns().stream().filter(c -> c.code().equals("sender_name")).findFirst().orElseThrow();
        assertThat(sender.personalData()).isEqualTo(new PersonalData(false, "sender_type", "STAFF"));
        assertThat(query.columns().getLast()).satisfies(c -> {
            assertThat(c.code()).isEqualTo("sender_type");
            assertThat(c.hidden()).isTrue();
        });
        List<Map<String, Object>> rows = run(spec, query);
        assertThat(rows).hasSize(11);
        assertThat(rows.getFirst().get("created_time").toString()).contains("2026-03-02T00:30");
        assertThat(rows.getFirst().get("bales")).isEqualTo(2.0);
        assertThat(rows.getFirst().get("waybill_quantity")).isNull();
        assertThat(rows.getFirst().get("sender_type")).isEqualTo("WAREHOUSE");
    }

    @Test
    void hostileValuesStayValues() {
        assertThat(rows(NATIONAL, beneficiaries("filters", Map.of("product", Map.of("values", List.of("PRODUCT_X) OR (1")))))).isEmpty();
    }

    @Test
    void syncStatusListsUsersInScope() {
        List<Map<String, Object>> rows = rows(DISTRICT_A2, spec("templateCode", "SYNC_STATUS"));
        assertThat(values(rows, "username")).containsExactly("user-a2");
        assertThat(rows.getFirst().get("last_sync")).isNull();
        assertThat(values(rows(NATIONAL, spec("templateCode", "SYNC_STATUS", "sheets", List.of(Map.of("key", "data",
                "columns", List.of("last_sync"))))), "last_sync")).hasSize(2);
    }

    @Test
    void unsyncedDevicesAreThoseOverTheHoursOrNeverSynced() {
        // user-a1 synced 48 whole hours before the fixture's clock, user-a2 never did.
        assertThat(unsynced(Map.of())).isEqualTo(2);
        assertThat(unsynced(Map.of("not_synced_hours", Map.of("values", List.of(47))))).isEqualTo(2);
        assertThat(unsynced(Map.of("not_synced_hours", Map.of("values", List.of(48))))).isEqualTo(1);
        assertThat(rows(DISTRICT_A1, spec("templateCode", "UNSYNCED_DEVICES",
                "filters", Map.of("not_synced_hours", Map.of("values", List.of(4_294_967_295L)))))).isEmpty();
    }

    private static long unsynced(Map<String, Object> filters) {
        return QueryFixture.count(NATIONAL, spec("templateCode", "UNSYNCED_DEVICES", "filters", filters));
    }

    @Test
    void lookupsComeFromTheRegistryAndAnUnknownLookupIsRefused() {
        ResolvedSpec spec = resolve(QueryFixture.scope("NATIONAL_SUPERVISOR", "CTX-B", 1, "BND_COUNTRY_A"),
                spec("templateCode", "ITN_HOUSEHOLD_REGISTRATION_AND_DISTRIBUTION_EXTENDED"));
        ResolvedSheet sheet = spec.sheets().getFirst();
        assertThat(BUILDER.rows(spec, sheet, null).sql()).contains("argMax(mobile_number, row_version)");
        SpecColumn unknown = new SpecColumn("household_head_name", QueryFixture.CONFIG.column("household_head_name").orElseThrow(),
                new ColumnSource(null, "person.name", "r.head_individual_ref"), null, null);
        ResolvedSheet bad = new ResolvedSheet("x", "x", sheet.layout(), List.of(unknown), List.of(), null, null, List.of(),
                Map.of(), sheet.boundaryLevel(), null, null);
        assertThatThrownBy(() -> BUILDER.rows(spec, bad, null))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.INVALID_SPEC));
    }
}
