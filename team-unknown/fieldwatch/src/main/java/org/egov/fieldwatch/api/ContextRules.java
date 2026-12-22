package org.egov.fieldwatch.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/** What supervisors may write in a flag's context. */
final class ContextRules {
    private static final Set<String> CONTACT = Set.of("NONE", "CALL", "VISIT");
    private static final Set<String> ACTION = Set.of("CALL", "VISIT", "RETRAIN", "STOCK_RECOUNT", "DATA_FIX", "OTHER");

    private ContextRules() {}

    static void check(ObjectNode changes) {
        List<String> wrong = new ArrayList<>();
        changes.fields().forEachRemaining(e -> {
            if (!valid(e.getKey(), e.getValue())) wrong.add("context." + e.getKey());
        });
        if (!wrong.isEmpty()) throw new ApiException(422, "INVALID", "Check the marked fields.", wrong.toArray(String[]::new));
    }

    /** Sent fields replace the old ones; null removes a field. */
    static ObjectNode merge(ObjectNode current, ObjectNode changes) {
        ObjectNode merged = current.deepCopy();
        changes.fields().forEachRemaining(e -> {
            if (e.getValue().isNull()) merged.remove(e.getKey());
            else merged.set(e.getKey(), e.getValue());
        });
        return merged;
    }

    private static boolean valid(String name, JsonNode value) {
        return switch (name) {
            case "contact_made" -> value.isNull() || CONTACT.contains(value.asText());
            case "action_type" -> value.isNull() || ACTION.contains(value.asText());
            case "finding", "outcome" -> value.isNull() || value.isTextual() && value.asText().length() <= 500;
            case "action_due" -> value.isNull() || isDate(value);
            case "linked_flag_ids" -> value.isNull() || isIdList(value);
            default -> false;
        };
    }

    private static boolean isIdList(JsonNode value) {
        if (!value.isArray() || value.size() > 50) return false;
        for (JsonNode id : value) {
            if (!id.isIntegralNumber()) return false;
        }
        return true;
    }

    private static boolean isDate(JsonNode value) {
        try {
            LocalDate.parse(value.asText());
            return value.isTextual();
        } catch (DateTimeParseException e) {
            return false;
        }
    }
}
