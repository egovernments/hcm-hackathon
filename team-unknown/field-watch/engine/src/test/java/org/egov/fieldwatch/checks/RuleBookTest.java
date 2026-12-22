package org.egov.fieldwatch.checks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import java.io.IOException;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

/** The real rules.yaml with the real checks. Add a check's class here when its rule is switched on. */
class RuleBookTest {
    private final ObjectMapper mapper = new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);

    @Test
    void everyRuleThatIsOnRunsWithItsRealLimits() throws IOException {
        RuleBook book = new RuleBook(List.of(new DeliveryRateCheck(), new OutsideHoursCheck()), mapper);
        Instant eleven = Instant.parse("2026-01-15T17:30:00Z"); // 23:00 in India
        List<Delivery> late = IntStream.range(0, 60).mapToObj(i -> eleven.plusSeconds(i * 5L))
                .map(at -> new Delivery("W-1", "d1/b1/a1/", at, at)).toList();
        assertThat(book.run(late, "c1", ZoneId.of("Asia/Kolkata"))).extracting(f -> f.rule().id(), f -> f.measured().intValue())
                .containsExactlyInAnyOrder(tuple("R-RATE-01", 60), tuple("R-HOURS-01", 60));
    }

    @Test
    void refusesToStartWhenARuleThatIsOnHasNoCheck() {
        assertThatThrownBy(() -> new RuleBook(List.of(), mapper)).isInstanceOf(IllegalStateException.class)
                .hasMessageMatching("No check named \\S+ for rule \\S+");
    }

    @Test
    void everyRuleHasWhatTheFlagCardShows() throws IOException {
        List<Rule> rules = new RuleBook(List.of(new DeliveryRateCheck(), new OutsideHoursCheck()), mapper).rules();
        assertThat(rules).extracting(Rule::id).doesNotHaveDuplicates();
        assertThat(rules).allSatisfy(r -> {
            assertThat(r.severity()).isIn("high", "medium", "low");
            assertThat(r.title()).isNotBlank();
            assertThat(r.explanation()).contains("{measured}");
            assertThat(r.innocentReason()).isNotBlank();
        });
    }
}
