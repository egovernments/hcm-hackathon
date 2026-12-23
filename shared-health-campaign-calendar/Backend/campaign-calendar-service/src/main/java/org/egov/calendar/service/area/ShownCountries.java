package org.egov.calendar.service.area;

import org.egov.calendar.config.CalendarProperties;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * The countries the calendar shows, from calendar.countries (CALENDAR_COUNTRIES): names (india, nigeria) or ISO codes
 * (IN, NG). Each is read as its area-list key and its ISO code. Empty: every country is shown.
 */
@Component
public class ShownCountries {

    /** One country: its area-list key (india), its ISO code (IN, null when unknown) and how it was written. */
    public record Country(String key, String code, String given) {
    }

    private final List<Country> countries;

    public ShownCountries(CalendarProperties properties) {
        this.countries = properties.getCountries().stream().filter(StringUtils::hasText).map(ShownCountries::resolve)
                .distinct().toList();
    }

    public List<Country> list() {
        return countries;
    }

    /** Whether a country is shown: always when the setting is empty. */
    public boolean shows(String countryKey) {
        return countries.isEmpty() || countries.stream().anyMatch(c -> c.key().equals(countryKey));
    }

    /** "IN" or "india" (any case) as India's key and code. */
    public static Country resolve(String given) {
        String g = given.trim();
        if (g.matches("[A-Za-z]{2}")) {
            String code = g.toUpperCase(Locale.ROOT);
            String name = new Locale("", code).getDisplayCountry(Locale.ENGLISH);
            boolean known = !name.equalsIgnoreCase(code);
            return new Country(AreaNames.nameKey(known ? name : g), known ? code : null, g);
        }
        String key = AreaNames.nameKey(g);
        String code = Arrays.stream(Locale.getISOCountries())
                .filter(c -> AreaNames.nameKey(new Locale("", c).getDisplayCountry(Locale.ENGLISH)).equals(key))
                .findFirst().orElse(null);
        return new Country(key, code, g);
    }
}
