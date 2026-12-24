package org.egov.fieldwatch.campaigns;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Locale;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * The campaigns this service runs besides FIELDWATCH_CAMPAIGN, of the same state or of others.
 *
 * @param more        each one as tenant:campaign:day or tenant:campaign:day:timezone
 * @param schema      start of the name of each one's own schema in our database
 * @param connections most connections of each one to our database
 */
@ConfigurationProperties("fieldwatch.campaigns")
public record CampaignsProperties(@DefaultValue List<String> more, String schema, int connections) {
    private static final int LONGEST_NAME = 63; // Postgres cuts off the rest

    /** @param timezone null: the same as FIELDWATCH_TIMEZONE */
    record Campaign(String tenant, String id, LocalDate day, ZoneId timezone) {
        static Campaign of(String entry) {
            String[] parts = entry.trim().split(":");
            try {
                if (parts.length < 3 || parts.length > 4 || parts[0].isBlank() || parts[1].isBlank()) throw new IllegalArgumentException();
                return new Campaign(parts[0], parts[1], LocalDate.parse(parts[2]), parts.length == 4 ? ZoneId.of(parts[3]) : null);
            } catch (DateTimeParseException | IllegalArgumentException | java.time.zone.ZoneRulesException e) {
                throw new IllegalStateException("FIELDWATCH_CAMPAIGNS_MORE: '" + entry + "' must look like tenant:campaign:2026-01-15 or "
                        + "tenant:campaign:2026-01-15:Africa/Lagos", e);
            }
        }
    }

    List<Campaign> all() {
        return more.stream().filter(entry -> !entry.isBlank()).map(Campaign::of).toList();
    }

    /** One schema for each campaign, as HCM has one for each state. The name stays the same when the list changes. */
    String schemaOf(Campaign campaign) {
        String name = (schema + "_" + campaign.tenant() + "_" + campaign.id()).toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "_");
        if (name.length() > LONGEST_NAME) throw new IllegalStateException("The schema name " + name + " is too long for Postgres");
        return name;
    }
}
