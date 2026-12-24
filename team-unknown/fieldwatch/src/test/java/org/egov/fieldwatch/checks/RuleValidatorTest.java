package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.checks.Condition.Op;
import org.junit.jupiter.api.Test;

class RuleValidatorTest {
    private static final Rule RATE = TestRules.real("R-RATE-01");
    private final RuleValidator validator = new RuleValidator(RuleBookTest.realRunner());

    private static Rule when(String metric, Op op, Integer limit) {
        return RATE.toBuilder().when(List.of(new Condition(metric, op, limit == null ? null : BigDecimal.valueOf(limit), null))).build();
    }

    @Test
    void everyRuleThatIsOnCanRun() {
        assertThat(TestRules.all()).filteredOn(Rule::enabled).hasSize(12).allSatisfy(r -> assertThat(validator.problems(r)).as(r.id()).isEmpty());
    }

    @Test
    void areaLimitsAreChecked() {
        java.util.function.Function<AreaLimit, List<String>> problems = a -> validator.problems(RATE.toBuilder().areaLimits(List.of(a)).build());
        assertThat(problems.apply(new AreaLimit("d1/", 0, java.math.BigDecimal.valueOf(30), 10, "c1"))).isEmpty();
        assertThat(problems.apply(new AreaLimit("d1", 0, java.math.BigDecimal.valueOf(30), 10, null))).containsExactly("An area limit needs an area path that ends with /");
        assertThat(problems.apply(new AreaLimit("d1/<script>/", 0, java.math.BigDecimal.valueOf(30), 10, null))).singleElement().asString()
                .startsWith("The area path of an area limit has letters, digits");
        assertThat(problems.apply(new AreaLimit("d1/", 3, java.math.BigDecimal.valueOf(30), 10, null)))
                .containsExactly("The area limit for d1/ names condition 3, but when has 1");
        assertThat(problems.apply(new AreaLimit("d1/", 0, java.math.BigDecimal.valueOf(5000), 10, null)))
                .containsExactly("The area limit of deliveries_in_window for d1/ must be from 1 to 1000");
        assertThat(problems.apply(new AreaLimit("d1/", 0, java.math.BigDecimal.valueOf(30), -1, null)))
                .containsExactly("spotCheckEvery of the area limit for d1/ cannot be below 0");
        AreaLimit twice = new AreaLimit("d1/", 0, java.math.BigDecimal.valueOf(30), 10, null);
        assertThat(validator.problems(RATE.toBuilder().areaLimits(List.of(twice, twice)).build())).containsExactly("Two area limits for d1/ and the same condition");
    }

    @Test
    void namesAndRangesAreChecked() {
        assertThat(validator.problems(RATE.toBuilder().signal("moon").build())).containsExactly("There is no signal named moon");
        assertThat(validator.problems(when("homes_at_spot", Op.GT, 5))).containsExactly("worker_deliveries does not measure homes_at_spot");
        assertThat(validator.problems(when("deliveries_in_window", null, 5))).containsExactly("The condition on deliveries_in_window needs op: GT, GTE, LT or LTE");
        for (Integer limit : new Integer[] {null, 0, 1001}) {
            assertThat(validator.problems(when("deliveries_in_window", Op.GT, limit))).containsExactly("The limit of deliveries_in_window must be from 1 to 1000");
        }
        assertThat(validator.problems(when("deliveries_in_window", Op.GT, 1000))).isEmpty();
        assertThat(validator.problems(RATE.toBuilder().when(List.of()).build())).containsExactly("when needs at least one condition");
        assertThat(validator.problems(RATE.toBuilder().skipWhen(List.of(List.of())).build())).containsExactly("A group in skipWhen has no condition");
    }

    @Test
    void parametersAreChecked() {
        assertThat(validator.problems(RATE.toBuilder().params(Map.of("window_minutes", 10, "speed", 1)).build()))
                .containsExactly("worker_deliveries has no parameter named speed");
        for (Object wrong : new Object[] {0, 241, "10", 2.5, true}) {
            assertThat(validator.problems(RATE.toBuilder().params(Map.of("window_minutes", wrong)).build()))
                    .containsExactly("window_minutes must be a whole number from 1 to 240");
        }
        Rule sync = TestRules.real("R-SYNC-01");
        assertThat(validator.problems(sync.toBuilder().params(Map.of("flag_no_sync", 1)).build())).containsExactly("flag_no_sync must be true or false");
    }

    @Test
    void theTextsAreChecked() {
        assertThat(validator.problems(RATE.toBuilder().id("rate").severity("urgent").title(" ").innocentReason(null).build())).containsExactly(
                "id must look like R-RATE-01", "severity must be high, medium or low", "title is missing", "innocentReason is missing");
        assertThat(validator.problems(RATE.toBuilder().explanation("{measured} in {minutes}, {window_minutes} and {deliveries_in_window}").build()))
                .containsExactly("The explanation cannot fill in {minutes}");
        assertThat(validator.problems(RATE.toBuilder().title("x".repeat(121)).build())).containsExactly("title is longer than 120 characters");
    }
}
