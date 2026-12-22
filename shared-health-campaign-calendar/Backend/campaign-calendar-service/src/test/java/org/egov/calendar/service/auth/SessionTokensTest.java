package org.egov.calendar.service.auth;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import org.egov.calendar.config.CalendarProperties;
import org.junit.jupiter.api.Test;

import java.util.Date;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class SessionTokensTest {

    private static SessionTokens tokens(String secret, int hours) {
        CalendarProperties p = new CalendarProperties();
        p.getAuth().setTokenSecret(secret);
        p.getAuth().setTokenHours(hours);
        return new SessionTokens(p);
    }

    @Test
    void ourTokenNamesTheUser() {
        SessionTokens t = tokens("a-long-enough-secret-for-testing", 12);
        UUID id = UUID.randomUUID();
        var issued = t.issue(id);
        assertThat(issued.expiresAt()).isGreaterThan(System.currentTimeMillis() + 11 * 3_600_000L);
        assertThat(t.read(issued.token())).isEqualTo(new SessionTokens.Good(id));
    }

    @Test
    void aTokenFromAnotherSecretOrExpiredIsBad() throws Exception {
        UUID id = UUID.randomUUID();
        assertThat(tokens("secret-two-is-different-from-one", 12).read(tokens("secret-one-is-not-secret-two", 12).issue(id).token()))
                .isInstanceOf(SessionTokens.Bad.class);
        SignedJWT old = new SignedJWT(new JWSHeader(JWSAlgorithm.HS256), new JWTClaimsSet.Builder()
                .issuer(SessionTokens.ISSUER).subject(id.toString()).expirationTime(new Date(System.currentTimeMillis() - 1000)).build());
        old.sign(new MACSigner(java.security.MessageDigest.getInstance("SHA-256")
                .digest("same-secret-for-both-of-these".getBytes(java.nio.charset.StandardCharsets.UTF_8))));
        assertThat(tokens("same-secret-for-both-of-these", 12).read(old.serialize())).isInstanceOf(SessionTokens.Bad.class);
    }

    @Test
    void someoneElsesTokenIsNotOursAndIsIgnored() throws Exception {
        SessionTokens t = tokens("a-long-enough-secret-for-testing", 12);
        assertThat(t.read("4e0a6b5e-digit-access-token")).isInstanceOf(SessionTokens.NotOurs.class);
        SignedJWT other = new SignedJWT(new JWSHeader(JWSAlgorithm.HS256),
                new JWTClaimsSet.Builder().issuer("digit").subject("x").build());
        other.sign(new MACSigner(new byte[32]));
        assertThat(t.read(other.serialize())).isInstanceOf(SessionTokens.NotOurs.class);
    }

    @Test
    void anUnsignedTokenClaimingToBeOursIsBad() {
        var plain = new com.nimbusds.jwt.PlainJWT(new JWTClaimsSet.Builder().issuer(SessionTokens.ISSUER)
                .subject(UUID.randomUUID().toString()).expirationTime(new Date(System.currentTimeMillis() + 60_000)).build());
        assertThat(tokens("a-long-enough-secret-for-testing", 12).read(plain.serialize())).isInstanceOf(SessionTokens.Bad.class);
    }
}
