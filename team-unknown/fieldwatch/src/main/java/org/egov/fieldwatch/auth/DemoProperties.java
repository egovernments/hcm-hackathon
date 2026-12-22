package org.egov.fieldwatch.auth;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Demo supervisors, made from the areas in the campaign day because the campaign data has no supervisors.
 *
 * @param enabled      FIELDWATCH_DEMO. Off unless set to true
 * @param passwordHash FIELDWATCH_DEMO_PASSWORD_HASH. One bcrypt hash shared by every demo user. Never the password itself
 * @param mailTo       FIELDWATCH_DEMO_MAIL_TO. A test inbox that gets every demo user's alerts. Empty means no real address
 * @param levels       FIELDWATCH_DEMO_LEVELS. Optional: the boundary level of field supervisors, then of district supervisors,
 *                     as named in FIELDWATCH_AREA_LEVELS, such as "four,three". Empty: the parent of the last part, and the first part
 */
@ConfigurationProperties("fieldwatch.demo")
public record DemoProperties(@DefaultValue("false") boolean enabled, @DefaultValue("") String passwordHash,
                             @DefaultValue("") String mailTo, @DefaultValue List<String> levels) {}
