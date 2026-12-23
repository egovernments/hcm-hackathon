package org.egov.hcm.report.core.run;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Map;
import java.util.TreeMap;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

public final class RequestHash {

    private RequestHash() {
    }

    public static String of(JsonMapper json, Object body) {
        byte[] canonical = json.writeValueAsString(sorted(json, json.valueToTree(body))).getBytes(StandardCharsets.UTF_8);
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(canonical));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static JsonNode sorted(JsonMapper json, JsonNode node) {
        if (node.isObject()) {
            Map<String, JsonNode> fields = new TreeMap<>();
            for (Map.Entry<String, JsonNode> field : node.properties()) {
                // A field sent as null and a field left out are the same request.
                if (!field.getValue().isNull()) {
                    fields.put(field.getKey(), sorted(json, field.getValue()));
                }
            }
            ObjectNode out = json.createObjectNode();
            fields.forEach(out::set);
            return out;
        }
        if (node.isArray()) {
            ArrayNode out = json.createArrayNode();
            for (int i = 0; i < node.size(); i++) {
                out.add(sorted(json, node.get(i)));
            }
            return out;
        }
        return node;
    }
}
