package org.egov.fieldwatch.agent.guard;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.egov.fieldwatch.agent.model.AgentException;
import org.springframework.stereotype.Component;

/**
 * The last check on both sides of the model. Masking happens in the engine; this is the second lock.
 * <ul>
 *   <li>Out: no text of a request may look like a phone number, an email, a link, a long id or a hash, a place on a map, or markup. Such a
 *   request is refused and nothing reaches the model.</li>
 *   <li>Back: an answer must keep the contract's limits, and its texts must hold no links, markup, emails or phone numbers, because supervisors
 *   read them.</li>
 * </ul>
 * Errors name the field, never its value.
 */
@Component
public class DataGuard {
    /** Each pattern, with what it stands for. Plain counts, refs such as F12 and rule codes such as R-SYNC-01 pass. */
    private static final Map<String, Pattern> PERSONAL = Map.of(
            "phone", Pattern.compile("(?:\\+?\\d[\\s().-]?){8,}"),
            "email", Pattern.compile("[\\w.+-]+@[\\w-]+\\.[\\w.-]+"),
            "link", Pattern.compile("(?i)\\b(?:https?|ftp|file)://|\\bwww\\.|\\b[a-z0-9-]+\\.(?:com|org|net|io|gov)\\b"),
            "id", Pattern.compile("(?i)\\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-|\\b[0-9a-f]{16,}\\b"),
            "place", Pattern.compile("-?\\d{1,3}\\.\\d{4,}\\s*,\\s*-?\\d{1,3}\\.\\d{4,}"),
            "markup", Pattern.compile("<\\s*/?\\s*[a-zA-Z!]|\\]\\s*\\(|&#?\\w+;"));

    private final ObjectMapper json;
    private final Validator validator;

    public DataGuard(ObjectMapper json, Validator validator) {
        this.json = json;
        this.validator = validator;
    }

    /** @throws AgentException SENSITIVE_DATA when a text looks like personal data, and then nothing is sent */
    public void outgoing(Object request) {
        String field = firstSuspect(json.valueToTree(request), "");
        if (field != null) throw AgentException.sensitive(field);
    }

    /** @throws AgentException BAD_ANSWER when the answer breaks the contract's limits or its texts hold something a supervisor must not get */
    public <T> void answer(T answer) {
        Set<ConstraintViolation<T>> broken = validator.validate(answer);
        if (!broken.isEmpty()) {
            throw AgentException.badAnswer("The model's answer broke the contract at " + broken.iterator().next().getPropertyPath(), null);
        }
        String field = firstSuspect(json.valueToTree(answer), "");
        if (field != null) throw AgentException.badAnswer("The model's answer holds a link, markup or personal data at " + field, null);
    }

    /** The first field whose text matches a pattern, or null. Only texts are looked at: numbers are counts and limits. */
    static String firstSuspect(JsonNode node, String path) {
        if (node.isTextual()) return matches(node.asText()) ? path : null;
        if (node.isArray()) {
            for (int i = 0; i < node.size(); i++) {
                String found = firstSuspect(node.get(i), path + "[" + i + "]");
                if (found != null) return found;
            }
        } else if (node.isObject()) {
            for (Iterator<Map.Entry<String, JsonNode>> fields = node.fields(); fields.hasNext(); ) {
                Map.Entry<String, JsonNode> field = fields.next();
                String name = path.isEmpty() ? field.getKey() : path + "." + field.getKey();
                // A key can carry data too, such as the reason codes of a count.
                if (matches(field.getKey())) return name;
                String found = firstSuspect(field.getValue(), name);
                if (found != null) return found;
            }
        }
        return null;
    }

    static boolean matches(String text) {
        return PERSONAL.values().stream().anyMatch(p -> p.matcher(text).find());
    }

    /** What the guard looks for, for the documentation and the tests. */
    public static List<String> kinds() {
        return PERSONAL.keySet().stream().sorted().toList();
    }
}
