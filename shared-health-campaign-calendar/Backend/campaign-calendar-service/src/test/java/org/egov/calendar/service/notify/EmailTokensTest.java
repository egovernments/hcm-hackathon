package org.egov.calendar.service.notify;

import org.egov.calendar.config.CalendarProperties;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class EmailTokensTest {

    private static EmailTokens tokens(String secret) {
        CalendarProperties p = new CalendarProperties();
        p.getMail().setTokenSecret(secret);
        return new EmailTokens(p);
    }

    @Test
    void signedLinksOnlyWorkForTheirPurposeAndId() {
        EmailTokens t = tokens("secret-1");
        String token = t.sign("unsubscribe", "id-1");
        assertThat(t.verify("unsubscribe", "id-1", token)).isTrue();
        assertThat(t.verify("unsubscribe", "id-2", token)).isFalse();
        assertThat(t.verify("owner", "id-1", token)).isFalse();
        assertThat(t.verify("unsubscribe", "id-1", null)).isFalse();
        assertThat(tokens("secret-2").verify("unsubscribe", "id-1", token)).isFalse();
    }

    @Test
    void addressesAreCheckedAndNeverKeptInTheNoticeLog() {
        assertThat(EmailTokens.looksLikeEmail("a.b@example.org")).isTrue();
        assertThat(EmailTokens.looksLikeEmail("no-at.example.org")).isFalse();
        assertThat(EmailTokens.looksLikeEmail("a b@example.org")).isFalse();
        assertThat(EmailTokens.looksLikeEmail("a@b")).isFalse();
        assertThat(EmailTokens.recipientHash(" A@Example.org ")).isEqualTo(EmailTokens.recipientHash("a@example.org"))
                .hasSize(64).doesNotContain("@");
        assertThat(EmailTokens.mask("alice@example.org")).isEqualTo("a***@example.org");
    }

    @Test
    void randomTokensDiffer() {
        assertThat(EmailTokens.random()).isNotEqualTo(EmailTokens.random()).hasSizeGreaterThan(40);
    }

    @Test
    void aSignUpForAPlaceCoversWhatIsUnderIt() {
        assertThat(NotificationService.withAncestors("nigeria/plateau/jos north"))
                .containsExactly("nigeria/plateau/jos north", "nigeria/plateau", "nigeria");
        assertThat(NotificationService.withAncestors("MZ_NAMPULA_MOMA")).isEqualTo(List.of("MZ_NAMPULA_MOMA"));
    }
}
