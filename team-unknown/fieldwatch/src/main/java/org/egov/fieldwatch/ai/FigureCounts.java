package org.egov.fieldwatch.ai;

import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.ai.AskedDays.Period;
import org.egov.fieldwatch.ai.Asker.GroupRow;
import org.egov.fieldwatch.ai.Asker.Search;
import org.egov.fieldwatch.ai.FigureFile.Figure;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.Sort;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.store.FlagScope;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The saved numbers of the campaign: one for each figure, area and day, so an earlier day or campaign can be asked about too.
 * What single workers recorded is known for the loaded day only, and stays in memory.
 */
@Repository
@RequiredArgsConstructor
class FigureCounts {
    /** @param total how many rows there are, also those not listed */
    record Rows(long total, List<GroupRow> rows) {}

    private final JdbcClient db;
    private final FlagScope scope;
    private final FieldWatchProperties properties;
    private final CampaignDay day;
    private final FigureProperties settings;
    private final TransactionTemplate together;

    /** Replaces what was saved for this day. The row without an area says that the day was read, also when a figure was zero. */
    void save(String campaign, LocalDate date, List<String> figures, List<FigureReader.Row> rows) {
        if (!figures.containsAll(rows.stream().map(FigureReader.Row::figure).toList())) throw new IllegalStateException("A figure file gives a figure that it does not name");
        List<FigureReader.Row> all = Stream.concat(figures.stream().map(f -> new FigureReader.Row(f, "", 0)), rows.stream()).toList();
        together.executeWithoutResult(tx -> {
            db.sql("DELETE FROM campaign_figure WHERE tenant = ? AND campaign = ? AND day = ? AND figure = ANY(?)")
                    .params(properties.tenant(), campaign, date, figures.toArray(String[]::new)).update();
            // Accounts are read in groups, so an area can come more than once.
            all.forEach(r -> db.sql("INSERT INTO campaign_figure (tenant, campaign, day, figure, area_path, amount) VALUES (?, ?, ?, ?, ?, ?)"
                    + " ON CONFLICT (tenant, campaign, day, figure, area_path) DO UPDATE SET amount = campaign_figure.amount + EXCLUDED.amount")
                    .params(properties.tenant(), campaign, date, r.figure(), r.area(), r.amount()).update());
        });
    }

    boolean isSaved(String campaign, LocalDate date, List<Figure> figures) {
        List<String> saved = db.sql("SELECT figure FROM campaign_figure WHERE tenant = ? AND campaign = ? AND day = ? AND area_path = ''")
                .params(properties.tenant(), campaign, date).query(String.class).list();
        return saved.containsAll(figures.stream().map(Figure::code).toList());
    }

    /** The campaign that runs now, or the one before it in the same state. Empty when nothing was saved about it. */
    Optional<String> campaign(boolean last) {
        if (last && settings.hasLast()) return Optional.of(settings.lastCampaign());
        List<String> newestFirst = db.sql("SELECT campaign FROM campaign_figure WHERE tenant = ? GROUP BY campaign ORDER BY max(day) DESC, campaign")
                .param(properties.tenant()).query(String.class).list();
        // An engine without a campaign, as in the tests and the demo, takes the newest.
        String now = properties.campaign() == null || properties.campaign().isBlank() ? newestFirst.stream().findFirst().orElse("") : properties.campaign();
        int at = newestFirst.indexOf(now);
        if (!last) return at < 0 ? Optional.empty() : Optional.of(now);
        return newestFirst.stream().skip(at + 1L).findFirst();
    }

    /** The newest day of a campaign with any number in the user's areas. */
    Optional<LocalDate> newestDay(String campaign, Viewer viewer) {
        return scope.query("SELECT max(f.day) FROM campaign_figure f WHERE " + FlagScope.VISIBLE, viewer).param("campaign", campaign).query(LocalDate.class).optional();
    }

    /** Every part of every area path with numbers in the user's areas, so an area without flags can be asked about too. */
    List<String> places(Viewer viewer) {
        return scope.query("SELECT DISTINCT part FROM campaign_figure f CROSS JOIN LATERAL unnest(string_to_array(f.area_path, '/')) AS part WHERE part <> '' AND "
                + FlagScope.VISIBLE, viewer).query(String.class).list();
    }

    /**
     * The first and last day in this period for which a figure was read. Days before the campaign began or after it ended are left out, unless there
     * is nothing else. Empty when no day was read, so "not read" is never told as zero.
     */
    Optional<Period> read(Figure figure, String campaign, Period asked) {
        return db.sql("SELECT coalesce(min(day) FILTER (WHERE busy), min(day)) AS first, coalesce(max(day) FILTER (WHERE busy), max(day)) AS last FROM (SELECT day,"
                + " EXISTS (SELECT 1 FROM campaign_figure o WHERE o.tenant = c.tenant AND o.campaign = c.campaign AND o.day = c.day AND o.amount > 0) AS busy"
                + " FROM campaign_figure c WHERE tenant = :tenant AND campaign = :campaign AND figure = :figure AND area_path = '') AS d"
                + " WHERE (CAST(:from AS date) IS NULL OR day >= :from) AND (CAST(:to AS date) IS NULL OR day <= :to)")
                .param("tenant", properties.tenant()).param("campaign", campaign).param("figure", figure.code()).param("from", asked.from()).param("to", asked.to())
                .query((rs, n) -> new Period(rs.getObject("first", LocalDate.class), rs.getObject("last", LocalDate.class))).optional().filter(p -> p.from() != null);
    }

    long total(Figure figure, Search search, String campaign, Viewer viewer) {
        return select("SELECT coalesce(sum(f.amount), 0) FROM campaign_figure f", "", figure, search, campaign, viewer).query(Long.class).single();
    }

    /** By day, by smallest area or by larger area. */
    Rows groups(Figure figure, Search search, String campaign, Viewer viewer) {
        String name = switch (search.show()) {
            case DAYS -> "SELECT CAST(f.day AS text) AS name";
            case SUBAREAS -> FlagLookup.ONE_DOWN;
            default -> "SELECT f.area_path AS name";
        };
        String order = search.sort() == Sort.FEWEST ? "amount, g.name" : search.show() == Show.DAYS && search.sort() == Sort.OLDEST ? "g.name"
                : search.show() == Show.DAYS && search.limit() > 1 ? "g.name DESC" : "amount DESC, g.name";
        long[] total = {0};
        List<GroupRow> rows = select("SELECT g.name, sum(f.amount) AS amount, count(*) OVER () AS total FROM campaign_figure f JOIN LATERAL (" + name + ") g ON true",
                " AND f.amount > 0 GROUP BY g.name ORDER BY " + order + " LIMIT :limit", figure, search, campaign, viewer).param("limit", search.limit()).query((rs, n) -> {
                    total[0] = rs.getLong("total");
                    return row(rs.getString("name"), rs.getLong("amount"));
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

    private static GroupRow row(String name, long amount) {
        return new GroupRow(name, amount, 0, 0, 0, List.of(), List.of());
    }

    private JdbcClient.StatementSpec select(String columns, String end, Figure figure, Search search, String campaign, Viewer viewer) {
        String where = " WHERE f.figure = :figure AND " + FlagScope.VISIBLE + " AND (CAST(:from AS date) IS NULL OR f.day >= :from) AND (CAST(:to AS date) IS NULL OR f.day <= :to)"
                + (search.areas().isEmpty() ? "" : " AND EXISTS (SELECT 1 " + FlagLookup.ASKED + ")");
        return scope.query(columns + where + end, viewer).param("campaign", campaign).param("figure", figure.code())
                .param("from", search.period().from()).param("to", search.period().to())
                .param("places", FlagLookup.lower(search.areas()).toArray(String[]::new));
    }
}
