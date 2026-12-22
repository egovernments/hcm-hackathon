package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.List;
import java.util.stream.Stream;
import org.egov.fieldwatch.learn.LimitAdvisor;
import org.junit.jupiter.api.Test;

class LimitAdvisorTest {
    private static final BigDecimal LIMIT = new BigDecimal("20");

    static List<BigDecimal> values(String... values) {
        return Stream.of(values).map(BigDecimal::new).toList();
    }

    @Test
    void suggestsTheHighestDismissedValue() {
        assertThat(LimitAdvisor.suggest(LIMIT, values("21", "23", "22"), values("30"))).contains(new BigDecimal("23"));
        assertThat(LimitAdvisor.suggest(LIMIT, values("21", "22", "23"), values())).contains(new BigDecimal("23"));
    }

    @Test
    void staysBelowTheLowestConfirmedValue() {
        assertThat(LimitAdvisor.suggest(LIMIT, values("21", "22", "23"), values("30", "22"))).contains(new BigDecimal("21"));
    }

    @Test
    void twoDismissalsAreNotEnough() {
        assertThat(LimitAdvisor.suggest(LIMIT, values("21", "22"), values())).isEmpty();
    }

    @Test
    void neverSuggestsTheSameOrALowerLimit() {
        assertThat(LimitAdvisor.suggest(LIMIT, values("21", "22", "23"), values("21"))).isEmpty();
        assertThat(LimitAdvisor.suggest(new BigDecimal("23"), values("21", "22", "23"), values())).isEmpty();
    }

    @Test
    void decimalsAreRoundedWithoutLosingAConfirmedFlag() {
        assertThat(LimitAdvisor.suggest(LIMIT, values("21", "22", "23.4"), values())).contains(new BigDecimal("24"));
        assertThat(LimitAdvisor.suggest(LIMIT, values("21", "22", "23.4"), values("22.5"))).contains(new BigDecimal("22"));
    }
}
