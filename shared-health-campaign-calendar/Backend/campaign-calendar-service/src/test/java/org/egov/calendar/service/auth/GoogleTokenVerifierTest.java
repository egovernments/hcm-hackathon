package org.egov.calendar.service.auth;

import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import org.egov.calendar.config.CalendarProperties;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.util.Date;
import java.util.List;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;

/** Google's keys are replaced by a key made here; everything else is checked as for a real Google token. */
class GoogleTokenVerifierTest {

    private static RSAKey googleKey;
    private static RSAKey otherKey;
    private static GoogleTokenVerifier verifier;

    @BeforeAll
    static void setUp() throws Exception {
        googleKey = new RSAKeyGenerator(2048).keyID("g1").generate();
        otherKey = new RSAKeyGenerator(2048).keyID("g1").generate();
        CalendarProperties p = new CalendarProperties();
        p.getAuth().setGoogleClientIds(List.of("our-app.apps.googleusercontent.com"));
        verifier = new GoogleTokenVerifier(p, new ImmutableJWKSet<>(new JWKSet(googleKey.toPublicJWK())));
    }

    private static String token(RSAKey key, Consumer<JWTClaimsSet.Builder> change) throws Exception {
        JWTClaimsSet.Builder c = new JWTClaimsSet.Builder()
                .issuer("https://accounts.google.com").audience("our-app.apps.googleusercontent.com")
                .subject("1234567890").claim("email", "Partner@Example.org").claim("email_verified", true)
                .claim("name", "Pat Partner").issueTime(new Date()).expirationTime(new Date(System.currentTimeMillis() + 600_000));
        change.accept(c);
        SignedJWT jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID("g1").type(JOSEObjectType.JWT).build(), c.build());
        jwt.sign(new RSASSASigner(key));
        return jwt.serialize();
    }

    @Test
    void aGoogleTokenForOurAppIsAccepted() throws Exception {
        var u = verifier.verify(token(googleKey, c -> { }));
        assertThat(u).isNotNull();
        assertThat(u.sub()).isEqualTo("1234567890");
        assertThat(u.email()).isEqualTo("partner@example.org");
        assertThat(u.name()).isEqualTo("Pat Partner");
    }

    @Test
    void anythingElseIsRefused() throws Exception {
        assertThat(verifier.verify(token(otherKey, c -> { }))).as("not signed by Google").isNull();
        assertThat(verifier.verify(token(googleKey, c -> c.audience("someone-elses-app")))).as("another app").isNull();
        assertThat(verifier.verify(token(googleKey, c -> c.issuer("https://evil.example")))).as("not Google").isNull();
        assertThat(verifier.verify(token(googleKey, c -> c.expirationTime(new Date(System.currentTimeMillis() - 120_000)))))
                .as("expired").isNull();
        assertThat(verifier.verify(token(googleKey, c -> c.claim("email_verified", false)))).as("email not verified").isNull();
        assertThat(verifier.verify("not-a-token")).isNull();
        assertThat(verifier.verify(null)).isNull();
    }

    @Test
    void offWithoutAClientId() throws Exception {
        var off = new GoogleTokenVerifier(new CalendarProperties(), new ImmutableJWKSet<>(new JWKSet(googleKey.toPublicJWK())));
        assertThat(off.enabled()).isFalse();
        assertThat(off.verify(token(googleKey, c -> { }))).isNull();
    }
}
