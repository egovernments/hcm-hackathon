package org.egov.hcm.report.core.query;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.egov.hcm.report.core.query.QueryFixture.DISTRICT_A1;
import static org.egov.hcm.report.core.query.QueryFixture.NATIONAL;
import static org.egov.hcm.report.core.query.QueryFixture.rows;
import static org.egov.hcm.report.core.query.QueryFixture.spec;

import com.clickhouse.client.api.data_formats.internal.BinaryStreamReader;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.junit.jupiter.api.Test;

class RegistrationAnomaliesBuilderTests {

    static final String CODE = "REGISTRATION_SPEED_AND_CLUSTER_ANOMALIES";

    static List<String> lines(ResolvedScope scope, Map<String, Object> spec) {
        return rows(scope, spec).stream().map(row -> row.get("username") + " " + row.get("max_registrations_in_1_minute") + " "
                + row.get("minutes_over_threshold") + " " + row.get("total_registrations") + " "
                + row.get("max_registrations_within_radius") + " " + "%.2f".formatted(((Number) row.get("cluster_pct")).doubleValue())
                + " " + row.get("coordinates")).toList();
    }

    @Test
    void perUserBurstsAndClustersInsideTheScope() {
        assertThat(lines(DISTRICT_A1, spec("templateCode", CODE))).containsExactly("user-a1 4 2 9 5 55.56 1.25,2.5");
        assertThat(lines(NATIONAL, spec("templateCode", CODE))).containsExactly(
                "user-a2 2 0 2 2 100.00 3.25,4.25",
                "user-a1 4 2 9 6 66.67 3.5,4.5");
    }

    @Test
    void theThresholdIsAValueAndTheRadiusIsFixed() {
        assertThat(lines(NATIONAL, spec("templateCode", CODE,
                "filters", Map.of("per_minute_threshold", Map.of("values", List.of(1)))))).containsExactly(
                "user-a2 2 1 2 2 100.00 3.25,4.25",
                "user-a1 4 4 9 6 66.67 3.5,4.5");
        assertThatThrownBy(() -> rows(NATIONAL, spec("templateCode", CODE,
                "filters", Map.of("radius_m", Map.of("values", List.of(50))))))
                .isInstanceOfSatisfying(ReportException.class, e -> assertThat(e.code()).isEqualTo(ErrorCode.INVALID_SPEC));
    }

    @Test
    void theDateRangeUsesTheRunTimezone() {
        Map<String, Object> utc = spec("templateCode", CODE,
                "filters", Map.of("date_range", Map.of("from", "2026-03-02", "to", "2026-03-02")));
        assertThat(lines(DISTRICT_A1, utc)).singleElement().satisfies(line -> assertThat(line).startsWith("user-a1 4 1 6 "));
        Map<String, Object> kolkata = new java.util.LinkedHashMap<>(utc);
        kolkata.put("timezone", "Asia/Kolkata");
        List<Map<String, Object>> rows = rows(DISTRICT_A1, kolkata);
        assertThat(rows).singleElement().satisfies(row -> {
            assertThat(row.get("total_registrations").toString()).isEqualTo("5");
            assertThat(((BinaryStreamReader.ArrayValue) row.get("times_over_threshold")).asList().getFirst().toString())
                    .contains("2026-03-02T13:30");
        });
    }
}
