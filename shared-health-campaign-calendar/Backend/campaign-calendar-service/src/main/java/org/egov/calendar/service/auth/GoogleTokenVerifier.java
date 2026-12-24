package org.egov.calendar.service.auth;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.jwk.source.JWKSourceBuilder;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jose.util.DefaultResourceRetriever;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.proc.DefaultJWTClaimsVerifier;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;
import org.egov.calendar.config.CalendarProperties;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.net.MalformedURLException;
import java.net.URI;
import java.util.HashSet;
import java.util.Set;

/**
 * Checks a Google sign-in token (the "ID token" Google's sign-in button gives the partner app): signed by Google
 * (keys fetched from Google and cached), issued by Google, for one of our client ids, not expired, and with a
 * verified email.
 */
@Component
public class GoogleTokenVerifier {

    /** What the calendar keeps from a Google token. */
    public record GoogleUser(String sub, String email, String name) {
    }

    private final CalendarProperties.Auth auth;
    private final JWKSource<SecurityContext> keys;

    @Autowired
    public GoogleTokenVerifier(CalendarProperties properties) throws MalformedURLException {
        // The library waits half a second for Google's keys, which a service that has just started can miss. The last keys
        // are kept for a while when Google cannot be reached.
        this(properties, JWKSourceBuilder.create(URI.create(properties.getAuth().getGoogleJwksUrl()).toURL(),
                        new DefaultResourceRetriever(3000, 3000, 51200))
                .retrying(true).outageTolerant(true).build());
    }

    GoogleTokenVerifier(CalendarProperties properties, JWKSource<SecurityContext> keys) {
        this.auth = properties.getAuth();
        this.keys = keys;
    }

    public boolean enabled() {
        return !auth.getGoogleClientIds().isEmpty();
    }

    /** The user in the token, or null when the token is not one Google gave to our app. */
    public GoogleUser verify(String idToken) {
        if (idToken == null || idToken.isBlank() || idToken.length() > 8192 || !enabled()) {
            return null;
        }
        try {
            DefaultJWTProcessor<SecurityContext> processor = new DefaultJWTProcessor<>();
            processor.setJWSKeySelector(new JWSVerificationKeySelector<>(JWSAlgorithm.RS256, keys));
            processor.setJWTClaimsSetVerifier(new DefaultJWTClaimsVerifier<>(new HashSet<>(auth.getGoogleClientIds()),
                    null, Set.of("sub", "email", "iss", "exp"), null));
            JWTClaimsSet claims = processor.process(idToken.trim(), null);
            if (!auth.getGoogleIssuers().contains(claims.getIssuer())) {
                return null;
            }
            Object verified = claims.getClaim("email_verified");
            if (!(Boolean.TRUE.equals(verified) || "true".equals(verified))) {
                return null;
            }
            return new GoogleUser(claims.getSubject(), claims.getStringClaim("email").trim().toLowerCase(java.util.Locale.ROOT),
                    claims.getStringClaim("name"));
        } catch (Exception e) {
            return null;
        }
    }
}
