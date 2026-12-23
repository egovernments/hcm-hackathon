package org.egov.hcm.report.core;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.springframework.stereotype.Component;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.json.JsonMapper;

@Component
public class Idempotency {

    private final JsonMapper canonical;

    public Idempotency(JsonMapper json) {
        this.canonical = json.rebuild().enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS).build();
    }

    public String hash(Object... parts) {
        byte[] body = canonical.writeValueAsString(List.of(parts)).getBytes(StandardCharsets.UTF_8);
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public static ReportException conflict(String idempotencyKey) {
        return new ReportException(ErrorCode.IDEMPOTENCY_KEY_CONFLICT,
                "This request key was already used for a different request.",
                "Use a new idempotencyKey for a new request.", Map.of("idempotencyKey", idempotencyKey));
    }
}
