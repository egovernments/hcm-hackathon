package org.egov.fieldwatch.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.time.Duration;
import java.util.List;
import java.util.stream.StreamSupport;
import org.egov.fieldwatch.TestRules;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleValidator;
import org.egov.fieldwatch.store.RuleStore;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Rules of the state aa in a made-up MDMS table of HCM. */
class StateRulesTest {
    private static final ObjectMapper MAPPER = new ObjectMapper().setPropertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE);
    private static final Rule RATE = TestRules.withLimit(TestRules.real("R-RATE-01"), "deliveries_in_window", 30).toBuilder().version(50).build();
    private static final String FROM = "From MDMS, FIELDWATCH.Rules";

    private final RuleStore store = mock(RuleStore.class);
    private final RuleValidator validator = mock(RuleValidator.class);
    private EmbeddedPostgres postgres;
    private JdbcClient admin;
    private HcmDatabase hcm;

    @BeforeEach
    void start() throws IOException {
        postgres = EmbeddedPostgres.start();
        admin = JdbcClient.create(postgres.getPostgresDatabase());
        admin.sql("CREATE SCHEMA aa").update();
        hcm = TestHcm.over(postgres);
        when(validator.problems(any())).thenReturn(List.of());
    }

    @AfterEach
    void stop() throws IOException {
        TestHcm.close(hcm);
        postgres.close();
    }

    private StateRules read(String schema, Duration every) {
        return new StateRules(hcm, validator, store, MAPPER, schema, every);
    }

    private void table() {
        admin.sql("CREATE TABLE aa.eg_mdms_data (tenantid text, uniqueidentifier text, schemacode text, data jsonb, isactive boolean)").update();
    }

    private void entry(String tenant, String schema, String id, String json, boolean active) {
        admin.sql("INSERT INTO aa.eg_mdms_data VALUES (?, ?, ?, ?::jsonb, ?)").params(tenant, id, schema, json, active).update();
    }

    private static String json(Rule rule) throws JsonProcessingException {
        return MAPPER.writeValueAsString(rule);
    }

    @Test
    void theActiveRulesOfThisStateGoToTheStore() throws JsonProcessingException {
        table();
        entry("aa", "FIELDWATCH.Rules", "1", json(RATE), true);
        entry("aa", "FIELDWATCH.Rules", "2", json(RATE.toBuilder().version(51).build()), false);
        entry("bb", "FIELDWATCH.Rules", "3", json(RATE.toBuilder().version(52).build()), true);
        entry("aa", "HCM.Other", "4", "{}", true);
        read("FIELDWATCH.Rules", Duration.ZERO).refresh();
        verify(store).seedForState(List.of(RATE), FROM);
    }

    @Test
    void aWrongEntryIsLeftOutAndTheOthersCount() throws JsonProcessingException {
        table();
        Rule wrong = RATE.toBuilder().signal("moon").build();
        when(validator.problems(wrong)).thenReturn(List.of("There is no signal named moon"));
        entry("aa", "FIELDWATCH.Rules", "1", "[1]", true);
        entry("aa", "FIELDWATCH.Rules", "2", json(wrong), true);
        entry("aa", "FIELDWATCH.Rules", "3", json(RATE), true);
        read("FIELDWATCH.Rules", Duration.ZERO).refresh();
        verify(store).seedForState(List.of(RATE), FROM);
    }

    @Test
    void onlyAChangeIsSavedAndNotMoreOftenThanSet() throws JsonProcessingException {
        table();
        entry("aa", "FIELDWATCH.Rules", "1", json(RATE), true);
        StateRules always = read("FIELDWATCH.Rules", Duration.ZERO), hourly = read("FIELDWATCH.Rules", Duration.ofHours(1));
        for (int i = 0; i < 2; i++) always.refresh();
        verify(store, times(1)).seedForState(any(), any());
        hourly.refresh();
        entry("aa", "FIELDWATCH.Rules", "2", json(RATE.toBuilder().id("R-RATE-02").build()), true);
        hourly.refresh();
        verify(store, times(2)).seedForState(List.of(RATE), FROM);
        always.refresh();
        verify(store).seedForState(List.of(RATE, RATE.toBuilder().id("R-RATE-02").build()), FROM);
    }

    @Test
    void withoutMdmsTheRulesInUseStayAndTheChecksKeepReading() {
        read("FIELDWATCH.Rules", Duration.ZERO).refresh(); // no such table
        table();
        read("", Duration.ZERO).refresh(); // switched off
        verify(store, never()).seedForState(any(), any());
        assertThat(hcm.query("SELECT 1 AS one", (rs, n) -> rs.getInt("one"))).containsExactly(1); // a failed read would make this one rest
    }

    /** The schema for MDMS and the rules of rules.yaml have the same fields. */
    @Test
    void theMdmsSchemaFitsOurRules() throws IOException {
        JsonNode definition = MAPPER.readTree(new ClassPathResource("mdms/FIELDWATCH.Rules.json").getInputStream()).at("/SchemaDefinition/definition");
        List<String> known = names(definition.get("properties")), required = StreamSupport.stream(definition.get("required").spliterator(), false).map(JsonNode::asText).toList();
        for (Rule rule : TestRules.all()) {
            JsonNode written = MAPPER.valueToTree(rule);
            assertThat(known).containsAll(names(written));
            assertThat(names(written)).containsAll(required);
        }
    }

    private static List<String> names(JsonNode node) {
        return StreamSupport.stream(((Iterable<String>) node::fieldNames).spliterator(), false).toList();
    }
}
