package org.egov.calendar.service.area;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.web.models.AreaFetchRequest;
import org.egov.calendar.web.models.AreaFetchResult;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * At start, loads each country in calendar.countries from OpenStreetMap when it has no places yet. A country that
 * already has places below the country level (from a migration, an HCM upload or an earlier fetch) is left as it is,
 * so nothing is loaded twice. Runs in the background: the service starts at once, and a failure (OpenStreetMap busy or
 * down) is only logged and tried again at the next start.
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class CountryAreaLoader {

    /** What happened to one country at start. */
    public enum Outcome { ALREADY_LOADED, LOADED, UNKNOWN_COUNTRY, FAILED }

    private final ShownCountries countries;
    private final AreaRepository areas;
    private final OsmImportService osmImport;
    private final CalendarProperties properties;

    @EventListener(ApplicationReadyEvent.class)
    public void onReady() {
        if (!properties.getOsm().isLoadOnStartup() || countries.list().isEmpty()) {
            return;
        }
        Thread t = new Thread(this::loadAll, "country-area-loader");
        t.setDaemon(true);
        t.start();
    }

    void loadAll() {
        countries.list().forEach(this::load);
    }

    Outcome load(ShownCountries.Country c) {
        if (areas.countryExists(c.key()) && areas.hasChildren(c.key())) {
            log.info("Country {}: places already loaded, not fetched again", c.key());
            return Outcome.ALREADY_LOADED;
        }
        if (c.code() == null) {
            log.warn("Country \"{}\" in calendar.countries is not a known country name or ISO code: not loaded", c.given());
            return Outcome.UNKNOWN_COUNTRY;
        }
        try {
            AreaFetchResult r = osmImport.fetch(new AreaFetchRequest(c.code(), levels(c.code()), true));
            log.info("Country {}: {} places loaded from OpenStreetMap", r.getCountry(), r.getPlaces());
            if (!AreaNames.nameKey(r.getCountry()).equals(c.key())) {
                log.warn("Country {} is named \"{}\" in OpenStreetMap: write that name in calendar.countries to show it",
                        c.given(), r.getCountry());
            }
            return Outcome.LOADED;
        } catch (RuntimeException e) {
            log.warn("Country {}: could not load its places from OpenStreetMap ({}); trying again at the next start",
                    c.key(), e.getMessage());
            return Outcome.FAILED;
        }
    }

    /** "4:State,5:LGA" for the code, from calendar.osm.levels; default 4:Province,6:District. */
    List<AreaFetchRequest.Level> levels(String code) {
        String spec = properties.getOsm().getLevels().entrySet().stream()
                .filter(e -> e.getKey().equalsIgnoreCase(code)).map(Map.Entry::getValue).findFirst()
                .orElse("4:Province,6:District");
        List<AreaFetchRequest.Level> levels = new ArrayList<>();
        for (String part : spec.split(",")) {
            String[] lv = part.trim().split(":", 2);
            if (lv.length == 2 && StringUtils.hasText(lv[1])) {
                levels.add(new AreaFetchRequest.Level(Integer.parseInt(lv[0].trim()), lv[1].trim()));
            }
        }
        return levels;
    }
}
