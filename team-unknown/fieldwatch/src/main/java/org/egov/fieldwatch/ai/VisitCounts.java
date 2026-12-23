package org.egov.fieldwatch.ai;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.ai.Asker.GroupRow;
import org.egov.fieldwatch.ai.Asker.Search;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.Sort;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.store.FlagScope;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Repository;

/**
 * How many visits were recorded. Of every day only a number for each area is saved, so an earlier day or campaign can be asked about too.
 * What single workers recorded is known for the loaded day only, and stays in memory.
 */
@Repository
@RequiredArgsConstructor
class VisitCounts {
    /** @param days how many days have visits */
    record Totals(long visits, long days, long areas, LocalDate from, LocalDate to) {}

    /** @param total how many rows there are, also those not listed */
    record Rows(long total, List<GroupRow> rows) {}

    private final JdbcClient db;
    private final FlagScope scope;
    private final FieldWatchProperties properties;
    private final CampaignDay day;
    private Instant savedAt;

    /** Again whenever the campaign clock has moved, because more records may have arrived. */
    @Scheduled(fixedDelayString = "${fieldwatch.run-every-ms}")
    void saveToday() {
        Instant now = day.now();
        if (!day.isLoaded() || !properties.hasSource() || now.equals(savedAt)) return;
        save(properties.day(), day.arrivedBy(now));
        savedAt = now;
    }

    void save(LocalDate date, List<Delivery> deliveries) {
        deliveries.stream().collect(Collectors.groupingBy(Delivery::areaPath, Collectors.counting())).forEach((area, visits) -> db.sql("""
                INSERT INTO visit_count (tenant, campaign, day, area_path, visits) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (tenant, campaign, day, area_path) DO UPDATE SET visits = EXCLUDED.visits""")
                .params(properties.tenant(), properties.campaign(), date, area, visits).update());
    }

    /** The campaign that runs now, or the one before it in the same state. Empty when nothing was saved about it. */
    Optional<String> campaign(boolean last) {
        List<String> newestFirst = db.sql("SELECT campaign FROM visit_count WHERE tenant = ? GROUP BY campaign ORDER BY max(day) DESC, campaign")
                .param(properties.tenant()).query(String.class).list();
        // An engine without a campaign, as in the tests and the demo, takes the newest.
        String now = properties.campaign() == null || properties.campaign().isBlank() ? newestFirst.stream().findFirst().orElse("") : properties.campaign();
        int at = newestFirst.indexOf(now);
        if (!last) return at < 0 ? Optional.empty() : Optional.of(now);
        return newestFirst.stream().skip(at + 1L).findFirst();
    }

    /** The newest day of a campaign with visits in the user's areas. */
    Optional<LocalDate> newestDay(String campaign, Viewer viewer) {
        return scope.query("SELECT max(f.day) FROM visit_count f WHERE " + FlagScope.VISIBLE, viewer).param("campaign", campaign).query(LocalDate.class).optional();
    }

    /** Every part of every area path with visits in the user's areas, so an area without flags can be asked about too. */
    List<String> places(Viewer viewer) {
        return scope.query("SELECT DISTINCT part FROM visit_count f CROSS JOIN LATERAL unnest(string_to_array(f.area_path, '/')) AS part WHERE part <> '' AND "
                + FlagScope.VISIBLE, viewer).query(String.class).list();
    }

    Totals totals(Search search, String campaign, Viewer viewer) {
        return select("SELECT coalesce(sum(f.visits), 0) AS visits, count(DISTINCT f.day) AS days, count(DISTINCT f.area_path) AS areas, min(f.day) AS first, max(f.day) AS last"
                + " FROM visit_count f", "", search, campaign, viewer)
                .query((rs, n) -> new Totals(rs.getLong("visits"), rs.getLong("days"), rs.getLong("areas"), rs.getObject("first", LocalDate.class),
                        rs.getObject("last", LocalDate.class))).single();
    }

    /** By day, by smallest area or by larger area. */
    Rows groups(Search search, String campaign, Viewer viewer) {
        String name = switch (search.show()) {
            case DAYS -> "SELECT CAST(f.day AS text) AS name";
            case SUBAREAS -> FlagLookup.ONE_DOWN;
            default -> "SELECT f.area_path AS name";
        };
        String order = search.sort() == Sort.FEWEST ? "visits, g.name" : search.show() == Show.DAYS && search.sort() == Sort.OLDEST ? "g.name"
                : search.show() == Show.DAYS && search.limit() > 1 ? "g.name DESC" : "visits DESC, g.name";
        long[] total = {0};
        List<GroupRow> rows = select("SELECT g.name, sum(f.visits) AS visits, count(*) OVER () AS total FROM visit_count f JOIN LATERAL (" + name + ") g ON true",
                " GROUP BY g.name ORDER BY " + order + " LIMIT :limit", search, campaign, viewer).param("limit", search.limit()).query((rs, n) -> {
                    total[0] = rs.getLong("total");
                    return row(rs.getString("name"), rs.getLong("visits"));
                }).list();
        return new Rows(total[0], rows);
    }

    /** What each worker recorded on the loaded day. */
    Rows workers(Search search, Viewer viewer) {
        Map<String, String> names = db.sql("SELECT worker_ref, user_id FROM team_worker").query((rs, n) -> Map.entry(rs.getString(1), rs.getString(2))).list().stream()
                .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue, (a, b) -> a));
        List<String> asked = FlagLookup.lower(search.workers()), places = FlagLookup.lower(search.areas());
        Map<String, Long> visits = day.arrivedBy(day.now()).stream()
                .filter(d -> viewer.areas().stream().anyMatch(d.areaPath()::startsWith))
                .filter(d -> places.isEmpty() || places.stream().anyMatch(p -> ("/" + d.areaPath().toLowerCase(Locale.ROOT)).contains("/" + p + "/")))
                .collect(Collectors.groupingBy(d -> names.getOrDefault(d.workerRef(), d.workerRef()), Collectors.counting()));
        if (!asked.isEmpty()) visits.keySet().removeIf(w -> asked.stream().noneMatch(a -> a.equalsIgnoreCase(w) || a.equalsIgnoreCase(names.get(w))));
        int up = search.sort() == Sort.FEWEST ? 1 : -1;
        return new Rows(visits.size(), visits.entrySet().stream()
                .sorted((a, b) -> a.getValue().equals(b.getValue()) ? a.getKey().compareTo(b.getKey()) : up * Long.compare(a.getValue(), b.getValue()))
                .limit(search.limit()).map(e -> row(e.getKey(), e.getValue())).toList());
    }

    /** The day whose workers are known, or null. */
    LocalDate loadedDay() {
        return day.isLoaded() ? properties.day() : null;
    }

    private static GroupRow row(String name, long visits) {
        return new GroupRow(name, visits, 0, 0, 0, List.of(), List.of());
    }

    private JdbcClient.StatementSpec select(String columns, String end, Search search, String campaign, Viewer viewer) {
        String where = " WHERE " + FlagScope.VISIBLE + " AND (CAST(:from AS date) IS NULL OR f.day >= :from) AND (CAST(:to AS date) IS NULL OR f.day <= :to)"
                + (search.areas().isEmpty() ? "" : " AND EXISTS (SELECT 1 " + FlagLookup.ASKED + ")");
        return scope.query(columns + where + end, viewer).param("campaign", campaign).param("from", search.period().from()).param("to", search.period().to())
                .param("places", FlagLookup.lower(search.areas()).toArray(String[]::new));
    }
}
