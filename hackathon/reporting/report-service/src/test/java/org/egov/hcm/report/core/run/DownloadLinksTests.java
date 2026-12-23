package org.egov.hcm.report.core.run;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import org.egov.hcm.report.core.run.DownloadLinks.Target;
import org.junit.jupiter.api.Test;

class DownloadLinksTests {

    static final Instant NOW = Instant.parse("2030-01-01T00:00:00Z");
    static final Target TARGET = new Target("tenant.a", UUID.randomUUID(), 2, UUID.randomUUID(), "ROLE_A", NOW.plusSeconds(60));

    final DownloadLinks links = new DownloadLinks("a".repeat(32));

    @Test
    void aLinkGivesItsTargetBackUntilItExpires() {
        String token = links.sign(TARGET);
        assertThat(links.verify(token, NOW)).contains(TARGET);
        assertThat(links.verify(token, TARGET.expiresAt())).isEmpty();
    }

    @Test
    void anyChangedByteAnotherKeyOrGarbageIsRefused() {
        String token = links.sign(TARGET);
        byte[] bytes = Base64.getUrlDecoder().decode(token);
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] ^= 1;
            assertThat(links.verify(Base64.getUrlEncoder().withoutPadding().encodeToString(bytes), NOW)).isEmpty();
            bytes[i] ^= 1;
        }
        assertThat(new DownloadLinks("b".repeat(32)).verify(token, NOW)).isEmpty();
        assertThat(links.verify("", NOW)).isEmpty();
        assertThat(links.verify("not a link", NOW)).isEmpty();
    }

    @Test
    void aShortSecretStopsTheService() {
        assertThatThrownBy(() -> new DownloadLinks(" " + "a".repeat(31) + " ")).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("report.download.link-secret");
    }
}
