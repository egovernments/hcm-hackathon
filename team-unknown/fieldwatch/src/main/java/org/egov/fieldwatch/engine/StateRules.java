package org.egov.fieldwatch.engine;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleValidator;
import org.egov.fieldwatch.store.RuleStore;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.stereotype.Component;

/**
 * The state's own rules and limits, kept in HCM's MDMS like its other master data, so a state can change them in HCM's workbench.
 * An entry looks like a rule in rules.yaml. It counts when its version is higher than the one in use, and the old one is kept.
 */
@Slf4j
@Component
public class StateRules {
    private static final String READABLE = "SELECT coalesce(has_table_privilege(to_regclass('eg_mdms_data')::oid, 'SELECT'), false) AS readable";
    private static final String ENTRIES = """
            SELECT data::text AS entry FROM eg_mdms_data
            WHERE tenantid = split_part(:tenant, '.', 1) AND schemacode = :schema AND isactive ORDER BY uniqueidentifier""";

    private final HcmDatabase hcm;
    private final RuleValidator validator;
    private final RuleStore store;
    private final ObjectMapper mapper;
    private final String schema;
    private final Duration every;
    private List<String> last = List.of();
    private Instant next = Instant.MIN;

    StateRules(HcmDatabase hcm, RuleValidator validator, RuleStore store, ObjectMapper mapper, @Value("${fieldwatch.mdms.rules}") String schema,
               @Value("${fieldwatch.mdms.every}") Duration every) {
        this.hcm = hcm;
        this.validator = validator;
        this.store = store;
        this.mapper = mapper;
        this.schema = schema;
        this.every = every;
    }

    /** Before the checks run. Without MDMS, or when it cannot be read, the rules in use stay. */
    void refresh() {
        if (schema.isBlank() || Instant.now().isBefore(next)) return;
        try {
            List<String> entries = hcm.query(READABLE, (rs, n) -> rs.getBoolean("readable")).contains(true)
                    ? hcm.query(ENTRIES, Map.of("schema", schema), (rs, n) -> rs.getString("entry")) : List.of();
            if (!entries.equals(last)) {
                List<Rule> rules = usable(entries);
                store.seedForState(rules, "From MDMS, " + schema);
                log.info("MDMS has {} rules of this state, {} can run", entries.size(), rules.size());
                last = entries;
            }
            next = Instant.now().plus(every);
        } catch (HcmDatabase.RestingException e) {
            log.debug("The rules in MDMS wait: {}", e.getMessage());
        } catch (RuntimeException e) {
            next = Instant.now().plus(every);
            log.warn("The rules in MDMS could not be read, keeping those in use: {}", NestedExceptionUtils.getMostSpecificCause(e).getMessage());
        }
    }

    /** A wrong entry is left out, so it cannot stop the others. */
    private List<Rule> usable(List<String> entries) {
        List<Rule> rules = new ArrayList<>();
        for (String entry : entries) {
            try {
                Rule rule = mapper.readValue(entry, Rule.class);
                List<String> problems = validator.problems(rule);
                if (problems.isEmpty()) {
                    rules.add(rule);
                } else {
                    log.warn("Rule {} in MDMS cannot run: {}", rule.id(), String.join(". ", problems));
                }
            } catch (JsonProcessingException e) {
                log.warn("A rule in MDMS cannot be read: {}", e.getOriginalMessage());
            }
        }
        return rules;
    }
}
