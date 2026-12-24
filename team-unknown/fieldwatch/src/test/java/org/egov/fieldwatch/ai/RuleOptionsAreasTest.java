package org.egov.fieldwatch.ai;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.egov.fieldwatch.checks.AreaLimit;
import org.egov.fieldwatch.checks.Condition;
import org.egov.fieldwatch.checks.Condition.Op;
import org.egov.fieldwatch.checks.Rule;
import org.junit.jupiter.api.Test;

/** Learning for every limit of a rule, and for some areas only. Plain counting, so it is tested with made-up decisions. */
class RuleOptionsAreasTest {
    private static final LocalDate DAY = LocalDate.parse("2026-01-15");
    private static final LearningProperties SETTINGS = new LearningProperties(30, 30, 5, 3, 80, false, 1, 4, 2, 1.5, 10,
            List.of("R-DUP-01"), List.of("OTHER"));

    private static Rule rule(String id, Condition... when) {
        return Rule.builder().id(id).version(1).signal("made_up").title("Made up").severity("low").enabled(true).when(List.of(when)).build();
    }

    private static Condition c(String metric, Op op, int limit) {
        return new Condition(metric, op, BigDecimal.valueOf(limit), null);
    }

    /** A flag of rule R with the values of both conditions, decided in an area by a supervisor. */
    private static RuleOptions.PastFlag flag(String rule, String area, String by, boolean confirmed, int a, int b) {
        return new RuleOptions.PastFlag(rule, "W-" + a + b, DAY, BigDecimal.valueOf(a), confirmed, confirmed ? null : "THRESHOLD_TOO_STRICT",
                area + "b1/", by, Map.of("a", BigDecimal.valueOf(a), "b", BigDecimal.valueOf(b)));
    }

    private static RuleOptions.Option only(Rule rule, List<RuleOptions.PastFlag> flags) {
        CampaignCounts none = new CampaignCounts(org.mockito.Mockito.mock(org.egov.fieldwatch.checks.WorkerPatterns.class), null, List.of(),
                java.time.ZoneOffset.UTC);
        List<RuleOptions.Option> found = RuleOptions.find(none, flags, List.of(rule), Set.of(), SETTINGS).options();
        return found.isEmpty() ? null : found.get(0);
    }

    @Test
    void theLimitThatAvoidsMostFalseAlarmsIsSuggestedEvenWhenItIsNotTheFirst() {
        Rule rule = rule("R-TEST-01", c("a", Op.GT, 10), c("b", Op.LT, 50));
        List<RuleOptions.PastFlag> flags = new ArrayList<>();
        // a hardly varies, b does: the dismissed ones are at 40 to 45, the confirmed ones far lower.
        for (int i = 0; i < 6; i++) flags.add(flag("R-TEST-01", "d1/", "s1", false, i < 3 ? 11 : 25, 40 + i));
        for (int i = 0; i < 3; i++) flags.add(flag("R-TEST-01", "d1/", "s2", true, 20, 10 + i));
        RuleOptions.Option option = only(rule, flags);
        assertThat(option.condition()).isEqualTo(1);
        assertThat(option.limitNow()).isEqualTo(50);
        assertThat(option.suggested().limit()).as("lower is wider for LT").isEqualTo(40);
        assertThat(option.suggested().allAreas()).isTrue();
        assertThat(option.suggested().falseAlarmsAvoided()).isEqualTo(6);
        assertThat(option.evidence().supervisors()).isEqualTo(2);
    }

    @Test
    void aLimitThatWouldHideAConfirmedProblemInOneAreaIsOfferedForTheOtherAreasOnly() {
        Rule rule = rule("R-TEST-01", c("a", Op.GT, 10));
        List<RuleOptions.PastFlag> flags = new ArrayList<>();
        for (String area : List.of("d1/", "d2/")) {
            for (int i = 0; i < 4; i++) flags.add(flag("R-TEST-01", area, i % 2 == 0 ? "s1" : "s2", false, 13 + i, 0));
            flags.add(flag("R-TEST-01", area, "s1", true, 40, 0));
        }
        flags.add(flag("R-TEST-01", "d3/", "s3", true, 13, 0)); // a real problem just above the limit, in d3 only
        RuleOptions.Option option = only(rule, flags);
        assertThat(option.limits()).allSatisfy(l -> assertThat(l.allAreas()).isFalse());
        assertThat(option.suggested().limit()).as("the widest, within 1.5 times 10").isEqualTo(15);
        RuleOptions.AreaFacts d1 = option.evidence().areas().stream().filter(a -> a.area().equals("d1/")).findFirst().orElseThrow();
        RuleOptions.AreaFacts d3 = option.evidence().areas().stream().filter(a -> a.area().equals("d3/")).findFirst().orElseThrow();
        assertThat(d1.enough()).isTrue();
        assertThat(d1.options()).filteredOn(o -> o.limit() == 15).singleElement()
                .satisfies(o -> assertThat(o.usable()).isTrue()).satisfies(o -> assertThat(o.falseAlarmsAvoided()).isEqualTo(3));
        assertThat(d3.enough()).as("one answer from one supervisor").isFalse();
        assertThat(d3.options()).noneMatch(RuleOptions.AreaOption::usable);

        Rule decided = RuleOptions.inAreas(rule, 0, 15, List.of("d1/"), 10, "first");
        assertThat(decided.when().get(0).limit()).as("the state keeps its limit").isEqualByComparingTo("10");
        assertThat(decided.areaLimits()).containsExactly(new AreaLimit("d1/", 0, BigDecimal.valueOf(15), 10, "first"));
    }

    @Test
    void aRuleThatMustBeTheSameEverywhereGetsNoAreaLimit() {
        Rule rule = rule("R-DUP-01", c("a", Op.GT, 10));
        List<RuleOptions.PastFlag> flags = new ArrayList<>();
        for (int i = 0; i < 4; i++) flags.add(flag("R-DUP-01", "d1/", i % 2 == 0 ? "s1" : "s2", false, 13 + i, 0));
        flags.add(flag("R-DUP-01", "d3/", "s3", true, 13, 0));
        assertThat(only(rule, flags)).isNull();
    }

    @Test
    void withoutTheNumberOfAConfirmedFlagALimitIsNotChanged() {
        Rule rule = rule("R-TEST-01", c("a", Op.GT, 10), c("b", Op.GT, 10));
        List<RuleOptions.PastFlag> flags = new ArrayList<>();
        for (int i = 0; i < 4; i++) flags.add(flag("R-TEST-01", "d1/", "s1", false, 11, 12 + i));
        flags.add(new RuleOptions.PastFlag("R-TEST-01", "W-old", DAY, BigDecimal.valueOf(50), true, null)); // raised before values were kept
        RuleOptions.Option option = only(rule, flags);
        assertThat(option == null || option.condition() == 0).as("b of the old flag is unknown").isTrue();
    }

    @Test
    void aWiderLimitForTheWholeStateDropsAreaLimitsThatAreNoLongerWider() {
        Rule rule = rule("R-TEST-01", c("a", Op.GT, 10)).toBuilder().areaLimits(List.of(new AreaLimit("d1/", 0, BigDecimal.valueOf(12), 10, "c0"),
                new AreaLimit("d2/", 0, BigDecimal.valueOf(20), 10, "c0"))).build();
        Rule wider = RuleOptions.withoutNarrowAreaLimits(RuleOptions.with(rule, "low", 0, 15), 0);
        assertThat(wider.areaLimits()).extracting(AreaLimit::area).containsExactly("d2/");
    }

    @Test
    void anAreaIsTheFirstLevelsOfItsPath() {
        assertThat(RuleOptions.area("d1/b2/v3/", 1)).isEqualTo("d1/");
        assertThat(RuleOptions.area("d1/b2/v3/", 2)).isEqualTo("d1/b2/");
        assertThat(RuleOptions.area("d1/b2/", 5)).isEqualTo("d1/b2/");
        assertThat(RuleOptions.area("d1/b2/", 0)).isEqualTo("d1/b2/");
    }
}
