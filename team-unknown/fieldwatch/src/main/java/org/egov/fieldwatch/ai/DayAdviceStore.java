package org.egov.fieldwatch.ai;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import org.egov.fieldwatch.ai.MaskedDay.ComparedWith;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.config.Limits;
import org.egov.fieldwatch.engine.CampaignDay;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** The advice of this campaign. A supervisor reads only what is about their own areas. */
@Repository
public class DayAdviceStore {
    record Draft(String areaPath, String title, String message, String step, String source) {}

    /** Flags of one rule in one area on one day. */
    record RuleDay(String ruleId, String areaPath, String severity, int flagged, int stillOpen) {}

    public record Item(long id, String areaPath, String title, String message, String step, String source) {}

    /** @param sent what the AI was given, for campaign managers only */
    public record Day(LocalDate forDay, LocalDate fromDay, String comparedWith, String problem, String sent, List<Item> items) {}

    private final JdbcClient db;
    private final FieldWatchProperties properties;
    private final CampaignDay day;

    DayAdviceStore(JdbcClient db, FieldWatchProperties properties, CampaignDay day) {
        this.db = db;
        this.properties = properties;
        this.day = day;
    }

    boolean isMade(LocalDate day) {
        return db.sql("SELECT count(*) FROM day_advice_run WHERE tenant = ? AND campaign = ? AND for_day = ?")
                .params(properties.tenant(), properties.campaign(), day).query(Long.class).single() > 0;
    }

    /** The areas of the supervisor levels in fieldwatch.limits.advice.levels. */
    List<String> areas() {
        List<Integer> levels = Limits.current().advice().levels();
        if (levels.isEmpty()) return List.of();
        return db.sql("SELECT DISTINCT area_path FROM assignment WHERE level IN (:levels) ORDER BY area_path").param("levels", levels)
                .query(String.class).list();
    }

    List<RuleDay> flags(LocalDate day) {
        return db.sql("""
                SELECT rule_id, area_path, severity, count(*), count(*) FILTER (WHERE status = 'NEW') FROM flag
                WHERE campaign = ? AND tenant = ? AND day = ? GROUP BY rule_id, area_path, severity ORDER BY rule_id, area_path""")
                .params(properties.campaign(), properties.tenant(), day)
                .query((rs, n) -> new RuleDay(rs.getString(1), rs.getString(2), rs.getString(3), rs.getInt(4), rs.getInt(5))).list();
    }

    @Transactional
    void save(LocalDate day, LocalDate from, ComparedWith with, String sent, String problem, List<Draft> drafts) {
        long run = db.sql("""
                INSERT INTO day_advice_run (tenant, campaign, for_day, from_day, compared_with, sent, problem, created_at)
                VALUES (?, ?, ?, ?::date, ?, ?, ?, ?) RETURNING id""")
                .params(Arrays.asList(properties.tenant(), properties.campaign(), day, from, with == null ? null : with.name(), sent, problem,
                        Instant.now().atOffset(ZoneOffset.UTC))).query(Long.class).single();
        for (Draft d : drafts) {
            db.sql("INSERT INTO day_advice (run_id, area_path, title, message, step, source) VALUES (?, ?, ?, ?, ?, ?)")
                    .params(run, d.areaPath(), d.title(), d.message(), d.step(), d.source()).update();
        }
    }

    /** Empty while the advice for the loaded day is not made yet. */
    public Optional<Day> read(Viewer viewer) {
        record Run(long id, Day day) {}
        boolean manager = RuleLearning.mayDecide(viewer);
        return db.sql("SELECT * FROM day_advice_run WHERE tenant = ? AND campaign = ? AND for_day = ?::date")
                .params(Arrays.asList(properties.tenant(), properties.campaign(), day.day()))
                .query((rs, n) -> new Run(rs.getLong("id"), new Day(rs.getObject("for_day", LocalDate.class), rs.getObject("from_day", LocalDate.class),
                        rs.getString("compared_with"), manager ? rs.getString("problem") : null, manager ? rs.getString("sent") : null, List.of()))).optional()
                .map(run -> new Day(run.day().forDay(), run.day().fromDay(), run.day().comparedWith(), run.day().problem(), run.day().sent(), items(run.id(), viewer)));
    }

    private List<Item> items(long run, Viewer viewer) {
        return db.sql("""
                SELECT * FROM day_advice a WHERE run_id = :run
                  AND EXISTS (SELECT 1 FROM unnest(CAST(:areas AS text[])) AS v(path) WHERE starts_with(a.area_path, v.path)) ORDER BY id""")
                .param("run", run).param("areas", viewer.areaArray())
                .query((rs, n) -> new Item(rs.getLong("id"), rs.getString("area_path"), rs.getString("title"), rs.getString("message"),
                        rs.getString("step"), rs.getString("source"))).list();
    }
}
