package org.egov.hcm.report.adapter.localization;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.Proxy;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.AnalyticsTestStore;
import org.egov.hcm.report.adapter.clickhouse.ClickHouseAnalyticsStore;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;

class AnalyticsLabelsTests {

    private static final ClickHouseAnalyticsStore STORE = AnalyticsTestStore.store(Duration.ofSeconds(10), 100);
    private static final AnalyticsLabels LABELS = new AnalyticsLabels(STORE,
            new AnalyticsLabels.Settings("rpt_boundary_label", "en_IN", 2));

    @AfterAll
    static void close() {
        STORE.close();
    }

    @Test
    void newestNonEmptyValueWinsAndAMissingLabelIsTheCode() {
        assertThat(LABELS.labels("north", null, List.of("N_P1", "N_D1", "N_D2", "N_NONE", "N_P1")))
                .isEqualTo(Map.of("N_P1", "First Province", "N_D1", "River District", "N_D2", "N_D2", "N_NONE", "N_NONE"));
    }

    @Test
    void labelsBelongToOneTenantAndFallBackToTheDefaultLocale() {
        assertThat(LABELS.labels("south", "en_IN", List.of("N_P1"))).isEqualTo(Map.of("N_P1", "Other tenant"));
        assertThat(LABELS.labels("north", "fr_IN", List.of("N_P1", "N_D1", "N_NONE")))
                .isEqualTo(Map.of("N_P1", "Première province", "N_D1", "River District", "N_NONE", "N_NONE"));
        assertThat(LABELS.labels("north", "en_IN", List.of())).isEmpty();
    }

    @Test
    void ourOwnWordingFillsWhatTheStoreLacksInTheLanguageOfTheUserFirst() {
        String cycle = "HCM_REPORT_COLUMN_CYCLE";
        assertThat(LABELS.labels("north", "pt_MZ", List.of(cycle, "N_D1"))).isEqualTo(Map.of(cycle, "Ciclo", "N_D1", "River District"));
        assertThat(LABELS.labels("north", "sw_TZ", List.of(cycle))).isEqualTo(Map.of(cycle, "Cycle"));
    }

    @Test
    void withTheSourceDownTheCodesAndOurOwnWordingAreTheLabels() {
        AnalyticsStorePort down = (AnalyticsStorePort) Proxy.newProxyInstance(getClass().getClassLoader(),
                new Class<?>[] {AnalyticsStorePort.class}, (proxy, method, args) -> {
                    if (method.getName().equals("lookup")) {
                        throw new ReportException(ErrorCode.ANALYTICS_UNAVAILABLE, "down", "down", Map.of());
                    }
                    return null;
                });
        AnalyticsLabels labels = new AnalyticsLabels(down, new AnalyticsLabels.Settings("rpt_boundary_label", "en_IN", 2));
        String cycle = "HCM_REPORT_COLUMN_CYCLE";
        assertThat(labels.labels("north", "pt_MZ", List.of("N_P1", cycle))).isEqualTo(Map.of("N_P1", "N_P1", cycle, "Ciclo"));
        assertThat(labels.labels("north", null, List.of("N_D1"))).isEqualTo(Map.of("N_D1", "N_D1"));
    }
}
