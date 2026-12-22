package org.egov.fieldwatch.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** What a supervisor may write on a flag. */
class ContextRulesTest {
    private static ObjectNode json(String text) {
        try {
            return (ObjectNode) new ObjectMapper().readTree(text);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String ids(int count) {
        return IntStream.range(0, count).mapToObj(String::valueOf).collect(Collectors.joining(",", "[", "]"));
    }

    private static void refuses(String field, String value) {
        assertThatThrownBy(() -> ContextRules.check(json("{\"" + field + "\":" + value + "}")))
                .isInstanceOfSatisfying(ApiException.class, e -> {
                    assertThat(e.status).isEqualTo(422);
                    assertThat(e.body.code()).isEqualTo("INVALID");
                    assertThat(e.body.fields()).containsExactly("context." + field);
                });
    }

    @ParameterizedTest
    @ValueSource(strings = {"\"EMAIL\"", "1", "[\"CALL\"]", "\"\""})
    void refusesAnUnknownWayOfContact(String value) {
        refuses("contact_made", value);
    }

    @ParameterizedTest
    @ValueSource(strings = {"\"16/01/2026\"", "\"2026-02-30\"", "20260116", "\"\""})
    void refusesWhatIsNotADate(String value) {
        refuses("action_due", value);
    }

    @ParameterizedTest
    @ValueSource(strings = {"5", "[\"5\"]", "[1.5]"})
    void refusesWhatIsNotAListOfFlags(String value) {
        refuses("linked_flag_ids", value);
    }

    @Test
    void refusesLongTextsLongListsAndUnknownFields() {
        refuses("finding", "\"" + "x".repeat(501) + "\"");
        refuses("finding", "12");
        refuses("outcome", "[\"x\"]");
        refuses("action_type", "\"call\"");
        refuses("linked_flag_ids", ids(51));
        refuses("status", "\"CLOSED\"");
    }

    @Test
    void namesEveryWrongField() {
        assertThatThrownBy(() -> ContextRules.check(json("{\"contact_made\":\"EMAIL\",\"finding\":\"ok\",\"action_due\":\"soon\"}")))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.body.fields()).containsExactly("context.contact_made", "context.action_due"));
    }

    @Test
    void acceptsRealValuesAndNullToClearAField() {
        for (String field : new String[] {"contact_made", "action_type", "finding", "outcome", "action_due", "linked_flag_ids"}) {
            assertThatCode(() -> ContextRules.check(json("{\"" + field + "\":null}"))).doesNotThrowAnyException();
        }
        assertThatCode(() -> ContextRules.check(json("{\"contact_made\":\"VISIT\",\"action_type\":\"STOCK_RECOUNT\",\"finding\":\""
                + "x".repeat(500) + "\",\"action_due\":\"2026-01-16\",\"linked_flag_ids\":" + ids(50) + "}"))).doesNotThrowAnyException();
    }

    @Test
    void mergeReplacesWhatIsSentAndKeepsTheRest() {
        ObjectNode merged = ContextRules.merge(json("{\"finding\":\"old\",\"contact_made\":\"CALL\"}"),
                json("{\"finding\":\"new\",\"contact_made\":null}"));
        assertThat(merged).isEqualTo(json("{\"finding\":\"new\"}"));
    }
}
