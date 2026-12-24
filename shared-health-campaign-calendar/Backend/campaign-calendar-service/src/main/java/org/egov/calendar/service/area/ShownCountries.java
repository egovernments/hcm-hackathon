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

    /** Where the list came from: the calendar database, or the calendar.countries setting. */
    private final String source;

    /**
     * The ShownCountries master list first (calendar_mdms_data, module campaign-calendar); the calendar.countries
     * setting when the list has no records or cannot be read.
     */
    @org.springframework.beans.factory.annotation.Autowired
    public ShownCountries(CalendarProperties properties, org.egov.calendar.service.mdms.MasterLists lists) {
        List<String> given = fromMasterList(lists);
        String from = "the calendar database (campaign-calendar.ShownCountries)";
        if (given.isEmpty()) {
            given = properties.getCountries() == null ? List.of() : properties.getCountries();
            from = "the calendar.countries setting";
        }
        this.countries = given.stream().filter(StringUtils::hasText).map(ShownCountries::resolve).distinct().toList();
        this.source = from;
        org.slf4j.LoggerFactory.getLogger(ShownCountries.class).info("Countries shown: {} (from {})",
                countries.isEmpty() ? "all" : keys(), source);
    }

    public ShownCountries(CalendarProperties properties) {
        this(properties, null);
    }

    /** The active records' codes (ISO codes or names) from the ShownCountries list, or an empty list. */
    static List<String> fromMasterList(org.egov.calendar.service.mdms.MasterLists lists) {
        if (lists == null) {
            return List.of();
        }
        return lists.list("ShownCountries").stream()
                .filter(r -> !Boolean.FALSE.equals(r.get("active")))
                .map(r -> r.get("code") == null ? null : r.get("code").toString())
                .filter(StringUtils::hasText)
                .toList();
    }

    /** The shown countries' area-list keys (india, nigeria); empty: every country is shown. */
    public List<String> keys() {
        return countries.stream().map(Country::key).distinct().toList();
    }

    public String source() {
        return source;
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
