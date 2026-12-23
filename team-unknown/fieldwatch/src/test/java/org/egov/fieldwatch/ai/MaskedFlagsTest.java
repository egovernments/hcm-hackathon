package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.egov.fieldwatch.ai.MaskedFlags.Band;
import org.egov.fieldwatch.ai.MaskedFlags.Because;
import org.egov.fieldwatch.ai.MaskedFlags.Decided;
import org.egov.fieldwatch.ai.MaskedFlags.History;
import org.egov.fieldwatch.ai.MaskedFlags.Look;
import org.egov.fieldwatch.ai.MaskedFlags.Nearby;
import org.junit.jupiter.api.Test;

class MaskedFlagsTest {
    private static Band band(int measured, int limit) {
        return MaskedFlags.band(BigDecimal.valueOf(measured), BigDecimal.valueOf(limit));
    }

    @Test
    void theValueBecomesABand() {
        assertThat(List.of(band(21, 20), band(30, 20), band(31, 20), band(40, 20), band(60, 20), band(61, 20), band(1, 0)))
                .containsExactly(Band.UP_TO_1_5X, Band.UP_TO_1_5X, Band.UP_TO_2X, Band.UP_TO_2X, Band.UP_TO_3X, Band.OVER_3X, Band.LIMIT_ZERO);
        assertThat(List.of(MaskedFlags.nearby(1), MaskedFlags.nearby(2), MaskedFlags.nearby(4), MaskedFlags.nearby(5)))
                .containsExactly(Nearby.ONE, Nearby.FEW, Nearby.FEW, Nearby.MANY);
    }

    private static Decided decided(int measured, boolean confirmed) {
        return new Decided("R", BigDecimal.valueOf(measured), confirmed, confirmed ? null : "BULK_ENTRY");
    }

    private static History history(int measured, List<Decided> decided) {
        return MaskedFlags.history("R", BigDecimal.valueOf(measured), decided);
    }

    @Test
    void theDecisionsClosestInValueAreTheHistory() {
        List<Decided> some = new ArrayList<>(List.of(decided(21, false), decided(22, false), decided(23, false), decided(24, false)));
        assertThat(history(21, some)).isEqualTo(History.LITTLE);
        some.addAll(List.of(decided(25, false), decided(47, true), decided(48, true), decided(49, true)));
        assertThat(history(23, some)).isEqualTo(History.OFTEN_DISMISSED);
        assertThat(history(60, some)).as("49, 48, 47, 25, 24").isEqualTo(History.OFTEN_CONFIRMED);
        assertThat(MaskedFlags.history("other", BigDecimal.ONE, some)).isEqualTo(History.LITTLE);
        List<Decided> same = new ArrayList<>(Collections.nCopies(10, decided(1, true)));
        same.addAll(Collections.nCopies(10, decided(1, false)));
        assertThat(history(1, same)).as("equally close ones all count").isEqualTo(History.MIXED);
        assertThat(MaskedFlags.history("R", "t", "i", some).dismissalReasons()).isEqualTo(Map.of("BULK_ENTRY", 5));
        assertThat(MaskedFlags.history("R", "t", "i", some).confirmed()).isEqualTo("under 5");
    }

    @Test
    void everyReasonIsChecked() {
        Look all = new Look("R", "high", Band.OVER_3X, 1, Nearby.MANY, History.OFTEN_CONFIRMED);
        Look none = new Look("R", "low", Band.UP_TO_2X, 0, Nearby.FEW, History.MIXED);
        for (Because b : Because.values()) {
            boolean expected = Set.of(Because.FAR_ABOVE_LIMIT, Because.OFTEN_CONFIRMED, Because.SEVERAL_RULES, Because.MANY_NEARBY, Because.HIGH_SEVERITY).contains(b);
            assertThat(b.isTrueFor(all)).as(b.name()).isEqualTo(expected);
            assertThat(b.isTrueFor(none)).as(b.name()).isFalse();
        }
        assertThat(Because.MANY_NEARBY.supports(FlagOrder.Priority.FIRST)).isFalse();
        assertThat(Because.HIGH_SEVERITY.supports(FlagOrder.Priority.FIRST)).isFalse();
        assertThat(Because.OFTEN_DISMISSED.supports(FlagOrder.Priority.FIRST)).isFalse();
        assertThat(Because.OFTEN_CONFIRMED.supports(FlagOrder.Priority.LATER)).isFalse();
    }
}
