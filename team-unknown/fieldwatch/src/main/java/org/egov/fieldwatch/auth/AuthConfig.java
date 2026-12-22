package org.egov.fieldwatch.auth;

import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
class AuthConfig {
    /** Named, so it is never mistaken for the campaign clock. */
    static final String AUTH_CLOCK = "authClock";

    /** Real time, for sign-in expiry and lockouts. Tests replace it with a clock they can move. */
    @Bean(AUTH_CLOCK)
    Clock authClock() {
        return Clock.systemUTC();
    }
}
