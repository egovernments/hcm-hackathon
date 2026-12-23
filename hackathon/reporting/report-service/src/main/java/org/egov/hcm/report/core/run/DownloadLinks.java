package org.egov.hcm.report.core.run;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.Optional;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class DownloadLinks {

    static final int MIN_LENGTH = 32;
    private static final String ALGORITHM = "HmacSHA256";
    private static final int MAC_BYTES = 32;
    private static final int FIXED_BYTES = 44;

    public record Target(String tenantId, UUID runId, int part, UUID user, String role, Instant expiresAt) {
    }

    private final SecretKeySpec key;

    public DownloadLinks(@Value("${report.download.link-secret}") String secret) {
        String trimmed = secret == null ? "" : secret.strip();
        if (trimmed.length() < MIN_LENGTH) {
            throw new IllegalStateException("report.download.link-secret must be set and at least " + MIN_LENGTH
                    + " characters long.");
        }
        key = new SecretKeySpec(trimmed.getBytes(StandardCharsets.UTF_8), ALGORITHM);
    }

    public String sign(Target target) {
        byte[] names = (target.tenantId() + "|" + target.role()).getBytes(StandardCharsets.UTF_8);
        byte[] body = ByteBuffer.allocate(FIXED_BYTES + names.length)
                .putLong(target.runId().getMostSignificantBits()).putLong(target.runId().getLeastSignificantBits())
                .putLong(target.user().getMostSignificantBits()).putLong(target.user().getLeastSignificantBits())
                .putLong(target.expiresAt().getEpochSecond()).putInt(target.part()).put(names).array();
        return Base64.getUrlEncoder().withoutPadding().encodeToString(
                ByteBuffer.allocate(body.length + MAC_BYTES).put(body).put(mac(body)).array());
    }

    public Optional<Target> verify(String token, Instant now) {
        byte[] bytes;
        try {
            bytes = Base64.getUrlDecoder().decode(token);
        } catch (IllegalArgumentException e) {
            return Optional.empty();
        }
        int length = bytes.length - MAC_BYTES;
        if (length <= FIXED_BYTES || !MessageDigest.isEqual(mac(Arrays.copyOf(bytes, length)),
                Arrays.copyOfRange(bytes, length, bytes.length))) {
            return Optional.empty();
        }
        ByteBuffer body = ByteBuffer.wrap(bytes, 0, length);
        UUID runId = new UUID(body.getLong(), body.getLong());
        UUID user = new UUID(body.getLong(), body.getLong());
        Instant expiresAt = Instant.ofEpochSecond(body.getLong());
        int part = body.getInt();
        String[] names = StandardCharsets.UTF_8.decode(body).toString().split("\\|", 2);
        return now.isBefore(expiresAt)
                ? Optional.of(new Target(names[0], runId, part, user, names[1], expiresAt)) : Optional.empty();
    }

    private byte[] mac(byte[] body) {
        try {
            Mac mac = Mac.getInstance(ALGORITHM);
            mac.init(key);
            return mac.doFinal(body);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }
}
