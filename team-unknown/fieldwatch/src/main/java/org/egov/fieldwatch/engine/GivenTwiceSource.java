package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.stereotype.Component;

/**
 * Children who got a first dose on the campaign day although they already had one of the same medicine in the same round, from anyone.
 * Two strengths are the same medicine. Zinc or vitamins next to the malaria medicine are not.
 * Later doses of a course and doses given again after vomiting are normal. A campaign for households, such as bednets, has no such children.
 */
@Component
public class GivenTwiceSource {
    /**
     * One child, as seen by the worker who gave the second dose. arrivedAt is when the server had both records. wasOnServer says whether the
     * first one had arrived before the second dose was given. Holds no child id.
     */
    public record SecondDose(String workerRef, String areaPath, String firstWorkerRef, Instant firstAt, Instant givenAt, Instant arrivedAt,
                             boolean wasOnServer) {}

    private static final String FOR_HOUSEHOLDS = """
            SELECT 1 FROM eg_cm_campaign_details d JOIN project p ON p.id = d.projectid
            WHERE d.tenantid = :tenant AND d.campaignnumber = :campaign
              AND p.additionaldetails #>> '{projectType,beneficiaryType}' = 'HOUSEHOLD'""";

    /** The round, and whether this is a first dose that was not given again on purpose. */
    private static final String DETAILS = """
            SELECT ltrim(jsonb_path_query_first(t.additionaldetails, '$.fields[*] ? (@.key == "cycleIndex").value') #>> '{}', '0') AS round,
                   coalesce(ltrim(jsonb_path_query_first(t.additionaldetails, '$.fields[*] ? (@.key == "doseIndex").value') #>> '{}', '0'), '1') = '1'
                   AND NOT coalesce(jsonb_path_exists(t.additionaldetails, '$.fields[*] ? (@.key like_regex "^taskType$" flag "i" && @.value == "REDOSE"
                       || @.key like_regex "^readministered$" flag "i" && (@.value == "true" || @.value == true))'), false) AS first""";

    private static final String MEDICINES = """
            SELECT coalesce(v.productid, r.productvariantid) FROM task_resource r LEFT JOIN product_variant v ON v.id = r.productvariantid
            WHERE r.taskid = %s AND r.isdeleted IS NOT TRUE""";

    private static final String SQL = """
            WITH today AS MATERIALIZED (
                SELECT t.*, about.round FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (
                    SELECT id, clientcreatedby AS worker, projectbeneficiaryclientreferenceid AS child, projectid, clientcreatedtime AS given_at,
                           createdtime AS arrived_at, additionaldetails
                    FROM project_task
                    WHERE tenantid = :tenant AND createdby = account.id
                      AND createdtime >= :day_start AND createdtime <= :replay_end -- server time, the indexed column
                      AND status = 'ADMINISTRATION_SUCCESS' AND clientcreatedby <> '' AND projectid <> '' AND projectbeneficiaryclientreferenceid <> ''
                      AND clientcreatedtime >= :day_start AND clientcreatedtime < :day_end
                      AND createdtime >= clientcreatedtime
                    OFFSET 0) AS t
                CROSS JOIN LATERAL ({details}) AS about
                WHERE about.first
            )
            SELECT DISTINCT ON (c.worker, c.child) {worker} AS worker, c.projectid, {first_worker} AS first_worker, before.given_at AS first_at, c.given_at,
                   greatest(c.arrived_at, before.arrived_at) AS arrived_at, before.arrived_at <= c.given_at AS on_server
            FROM today c
            CROSS JOIN LATERAL ( -- the latest one before this dose
                SELECT t.clientcreatedby AS worker, t.clientcreatedtime AS given_at, t.createdtime AS arrived_at
                FROM project_task t CROSS JOIN LATERAL ({details}) AS about
                WHERE t.projectbeneficiaryclientreferenceid = c.child AND t.status = 'ADMINISTRATION_SUCCESS' AND t.clientcreatedby <> ''
                  AND t.clientcreatedtime < c.given_at AND t.clientcreatedtime >= c.given_at - :round_length::bigint
                  AND t.createdtime >= t.clientcreatedtime AND t.createdtime <= :replay_end
                  AND about.first AND about.round IS NOT DISTINCT FROM c.round
                  AND EXISTS ({medicines_now} INTERSECT {medicines_before})
                ORDER BY t.clientcreatedtime DESC LIMIT 1) AS before
            ORDER BY c.worker, c.child, c.given_at
            """.replace("{details}", DETAILS).replace("{medicines_now}", MEDICINES.formatted("c.id")).replace("{medicines_before}", MEDICINES.formatted("t.id"))
            .replace("{worker}", HcmDatabase.hashed("c.worker", "W"))
            .replace("{first_worker}", HcmDatabase.hashed("before.worker", "W"));

    private final HcmDatabase hcm;
    private final int accountsPerQuery;
    private List<SecondDose> doses;

    GivenTwiceSource(HcmDatabase hcm, TuningProperties tuning) {
        this.hcm = hcm;
        this.accountsPerQuery = tuning.visit().accountsPerQuery();
    }

    /** roundDays is how far back an earlier dose still belongs to the same round. Read once. */
    public synchronized List<SecondDose> doses(int roundDays) {
        if (doses == null) doses = List.copyOf(load(roundDays));
        return doses;
    }

    private List<SecondDose> load(int roundDays) {
        if (!hcm.query(FOR_HOUSEHOLDS, (rs, n) -> true).isEmpty()) return List.of();
        Map<String, String> areas = hcm.areas();
        List<SecondDose> rows = new ArrayList<>();
        hcm.queryByAccount(SQL.replace(":round_length", String.valueOf(roundDays * 86_400_000L)), accountsPerQuery, (rs, n) -> {
            String area = areas.get(rs.getString("projectid"));
            if (area != null) {
                rows.add(new SecondDose(rs.getString("worker"), area, rs.getString("first_worker"), Instant.ofEpochMilli(rs.getLong("first_at")),
                        Instant.ofEpochMilli(rs.getLong("given_at")), Instant.ofEpochMilli(rs.getLong("arrived_at")), rs.getBoolean("on_server")));
            }
            return null;
        });
        return rows;
    }
}
