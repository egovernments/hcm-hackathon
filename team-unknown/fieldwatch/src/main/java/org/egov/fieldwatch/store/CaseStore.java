package org.egov.fieldwatch.store;

import java.time.Instant;
import org.egov.fieldwatch.config.CaseProperties;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** Puts new flags that belong together into cases. It only groups: a flag's status, evidence and alerts stay as they are. */
@Repository
public class CaseStore {
    /** Flags that may be grouped. One far above its limit stays alone. A rule that allows none has no "times the limit". */
    private static final String MAY_JOIN = """
             f.tenant = :tenant AND f.status = 'NEW' AND f.worker_ref IS NOT NULL
             AND NOT (f.threshold > 0 AND f.measured >= :alone * f.threshold)""";
    private static final String FREE = "FROM flag f WHERE " + MAY_JOIN + " AND NOT EXISTS (SELECT 1 FROM flag_case_item i WHERE i.flag_id = f.id) ";
    private static final String COLUMNS = "INSERT INTO flag_case (tenant, campaign, area_path, review_due_at, close_due_at, created_at, kind, group_key, ";
    private static final String VALUES = "SELECT f.tenant, f.campaign, f.area_path, :review, :close, :now, ";
    private static final String AREA_KEY = "concat_ws('|', f.rule_id, f.area_path, f.day)", WORKER_KEY = "concat_ws('|', f.worker_ref, f.area_path)";

    private final JdbcClient db;
    private final CaseProperties settings;
    private final String tenant;

    CaseStore(JdbcClient db, CaseProperties settings, FieldWatchProperties properties) {
        this.db = db;
        this.settings = settings;
        this.tenant = properties.tenant();
    }

    /** Area cases first, because one shared cause explains the most flags. Returns how many flags joined a case. */
    @Transactional
    public int group(Instant now) {
        if (!settings.enabled()) return 0;
        create(COLUMNS + "rule_id, day) " + VALUES + "'AREA', " + AREA_KEY + ", f.rule_id, f.day " + FREE
                + "GROUP BY f.tenant, f.campaign, f.area_path, f.rule_id, f.day HAVING count(DISTINCT f.worker_ref) >= :least", settings.areaWorkers(), now);
        int joined = join("AREA", AREA_KEY, now);
        create(COLUMNS + "worker_ref) " + VALUES + "'WORKER', " + WORKER_KEY + ", f.worker_ref " + FREE
                + "GROUP BY f.tenant, f.campaign, f.area_path, f.worker_ref HAVING count(*) >= :least", settings.workerFlags(), now);
        return joined + join("WORKER", WORKER_KEY, now);
    }

    /** A case that still collects flags for the same key takes them, so there is no second one. */
    private void create(String sql, int least, Instant now) {
        db.sql(sql + " ON CONFLICT DO NOTHING").param("tenant", tenant).param("alone", settings.aloneTimes()).param("least", least)
                .param("review", FindingStore.at(now.plus(settings.review()))).param("close", FindingStore.at(now.plus(settings.close())))
                .param("now", FindingStore.at(now)).update();
    }

    /** A flag joins until the first decision, and gets the deadlines of its case unless its own are later. */
    private int join(String kind, String key, Instant now) {
        return db.sql("""
                WITH added AS (
                  INSERT INTO flag_case_item (flag_id, case_id, added_at)
                  SELECT f.id, c.id, :now FROM flag f JOIN flag_case c ON c.tenant = f.tenant AND c.campaign = f.campaign
                    AND c.kind = :kind AND c.started_at IS NULL AND c.group_key =\s""" + key + " WHERE " + MAY_JOIN + """

                  ON CONFLICT (flag_id) DO NOTHING RETURNING flag_id, case_id)
                UPDATE flag f SET ack_due_at = CASE WHEN f.ack_due_at IS NOT NULL THEN greatest(f.ack_due_at, c.review_due_at) END,
                                  close_due_at = CASE WHEN f.close_due_at IS NOT NULL THEN greatest(f.close_due_at, c.close_due_at) END
                FROM added a JOIN flag_case c ON c.id = a.case_id WHERE f.id = a.flag_id""")
                .param("tenant", tenant).param("alone", settings.aloneTimes()).param("kind", kind).param("now", FindingStore.at(now)).update();
    }
}
