package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.stereotype.Component;

/**
 * Children whose age a worker changed just before giving the medicine. HCM keeps only the newest birth date, so an older dose tells what
 * the age was: the app offers only the medicine for the age it has. When the new birth date does not fit that older dose, the age was changed.
 * When it fits a dose from another earlier round, the worker put the age back to what it was, and the child is not counted.
 * The age ranges come from the campaign's own project type in HCM ("3<=ageandage<=11" for SPAQ 1).
 * Birth dates are compared inside HCM's database and never selected.
 */
@Slf4j
@Component
public class AgeChangeSource {
    /** One child whose age was changed, and the dose that followed. younger is false when the child was made older. Holds no child id and no age. */
    public record AgeChange(String workerRef, String areaPath, boolean younger, Instant changedAt, Instant givenAt, Instant arrivedAt) {}

    /** The ages this amount of a medicine is for, in completed months, both ends included. */
    record Ages(String product, String amount, int from, int to) {}

    private static final String CONDITIONS = """
            SELECT DISTINCT v ->> 'productVariantId' AS product, v ->> 'quantity' AS amount, c ->> 'condition' AS condition
            FROM eg_cm_campaign_details d JOIN project p ON p.id = d.projectid
            CROSS JOIN LATERAL jsonb_path_query(p.additionaldetails, '$.projectType.cycles[*].deliveries[*].doseCriteria[*]') AS c
            CROSS JOIN LATERAL jsonb_path_query(c, '$.ProductVariants[*]') AS v
            WHERE d.tenantid = :tenant AND d.campaignnumber = :campaign AND v ->> 'productVariantId' <> ''""";
    // A further condition, such as a height, only narrows the ages. One with "or" could widen them, so it is not understood.
    private static final Pattern MONTHS =
            Pattern.compile("(\\d{1,4})(<=?)ageandage(<=?)(\\d{1,4})(?:and(?!.*(?:or|\\|\\|)).+)?", Pattern.CASE_INSENSITIVE);

    // An amount the project type does not name is compared with every age the medicine is for.
    private static final String SQL = """
            WITH allowed AS MATERIALIZED (
                SELECT product, amount::numeric AS amount, low::int AS low, high::int AS high
                FROM unnest(:products, :amounts, :low, :high) AS a(product, amount, low, high)
            ), changed AS MATERIALIZED (
                SELECT t.*, b.person, i.dateofbirth, i.clientlastmodifiedtime AS changed_at
                FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (
                    SELECT clientcreatedby AS worker, projectbeneficiaryclientreferenceid AS child, projectid, clientcreatedtime AS given_at,
                           createdtime AS arrived_at
                    FROM project_task
                    WHERE tenantid = :tenant AND createdby = account.id
                      AND createdtime >= :day_start AND createdtime <= :replay_end -- server time, the indexed column
                      AND status = 'ADMINISTRATION_SUCCESS' AND clientcreatedby <> '' AND projectid <> ''
                      AND clientcreatedtime >= :day_start AND clientcreatedtime < :day_end
                      AND createdtime >= clientcreatedtime
                    OFFSET 0) AS t
                CROSS JOIN LATERAL (SELECT beneficiaryclientreferenceid AS person FROM project_beneficiary
                                    WHERE clientreferenceid = t.child LIMIT 1) AS b
                CROSS JOIN LATERAL (SELECT dateofbirth, clientcreatedtime, clientlastmodifiedtime, clientlastmodifiedby FROM individual
                                    WHERE clientreferenceid = b.person LIMIT 1) AS i
                WHERE i.dateofbirth IS NOT NULL AND i.clientlastmodifiedtime > i.clientcreatedtime AND i.clientlastmodifiedby = t.worker
                  AND i.clientlastmodifiedtime BETWEEN t.given_at - :before::bigint AND t.given_at
            )
            SELECT DISTINCT ON (c.worker, c.person) %s AS worker, c.projectid, before.younger, c.changed_at, c.given_at, c.arrived_at
            FROM changed c
            CROSS JOIN LATERAL ( -- whether the new age fits any earlier dose, and which way the age went since the latest one
                SELECT bool_or(visit.fits) AS fits, (array_agg(visit.younger ORDER BY visit.at DESC))[1] AS younger
                FROM ( -- one visit can give several products, such as zinc with the malaria medicine: the age has to fit all of them
                    SELECT earlier.at, bool_and(fit.fits) AS fits, bool_or(NOT fit.fits AND age.months < range.low[1]) AS younger
                    FROM (SELECT clientreferenceid AS child FROM project_beneficiary
                          WHERE beneficiaryclientreferenceid = c.person OFFSET 0) AS registration -- some campaigns register a child again each round
                    CROSS JOIN LATERAL (SELECT id, clientcreatedtime AS at FROM project_task
                          WHERE projectbeneficiaryclientreferenceid = registration.child AND status = 'ADMINISTRATION_SUCCESS'
                            AND clientcreatedtime < c.changed_at OFFSET 0) AS earlier
                    CROSS JOIN LATERAL (SELECT productvariantid, quantity FROM task_resource
                                        WHERE taskid = earlier.id AND isdeleted IS NOT TRUE) AS dose
                    CROSS JOIN LATERAL (SELECT extract(year FROM a) * 12 + extract(month FROM a) AS months
                        FROM age(to_timestamp(earlier.at / 1000) AT TIME ZONE 'UTC', c.dateofbirth::timestamp) AS a) AS age
                    CROSS JOIN LATERAL (
                        SELECT array_agg(a.low ORDER BY a.low) AS low, array_agg(a.high ORDER BY a.low) AS high FROM allowed a
                        WHERE a.product = dose.productvariantid AND (a.amount = dose.quantity
                              OR NOT EXISTS (SELECT 1 FROM allowed n WHERE n.product = a.product AND n.amount = dose.quantity))) AS range
                    CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM unnest(range.low, range.high) AS one(low, high)
                        WHERE age.months BETWEEN one.low - :tolerance::int AND one.high + :tolerance::int) AS fits) AS fit
                    WHERE range.low IS NOT NULL
                    GROUP BY earlier.id, earlier.at) AS visit) AS before
            WHERE NOT before.fits
            ORDER BY c.worker, c.person, c.given_at
            """.formatted(HcmDatabase.hashed("c.worker", "W"));


    private final HcmDatabase hcm;
    private final int accountsPerQuery;
    /** By the two settings, the last used one at the end. Holds the rule that runs and the last preview. */
    private final Map<List<Integer>, List<AgeChange>> read = new LinkedHashMap<>(4, 0.75f, true);

    AgeChangeSource(HcmDatabase hcm, TuningProperties tuning) {
        this.hcm = hcm;
        this.accountsPerQuery = tuning.ages().accountsPerQuery();
    }

    /** Changes up to this many minutes before the dose. Birth dates are often estimates, so an age may be some months off. Read once for the same settings. */
    public synchronized List<AgeChange> changes(int minutesBefore, int toleranceMonths) {
        List<Integer> settings = List.of(minutesBefore, toleranceMonths);
        List<AgeChange> changes = read.get(settings);
        if (changes == null) {
            changes = List.copyOf(load(minutesBefore, toleranceMonths));
            if (read.size() > 1) read.remove(read.keySet().iterator().next());
            read.put(settings, changes);
        }
        return changes;
    }

    private List<AgeChange> load(int minutesBefore, int toleranceMonths) {
        List<Ages> ages = ages();
        if (ages.isEmpty()) {
            log.info("No medicine of this campaign has an age range in HCM, so age changes are not checked");
            return List.of();
        }
        Map<String, String> areas = hcm.areas();
        Map<String, Object> values = Map.of("before", minutesBefore * 60_000L, "tolerance", toleranceMonths,
                "products", ages.stream().map(Ages::product).toArray(String[]::new),
                "amounts", ages.stream().map(Ages::amount).toArray(String[]::new),
                "low", ages.stream().map(a -> String.valueOf(a.from())).toArray(String[]::new),
                "high", ages.stream().map(a -> String.valueOf(a.to())).toArray(String[]::new));
        List<AgeChange> rows = new ArrayList<>();
        hcm.queryByAccount(SQL, accountsPerQuery, values, (rs, n) -> {
            String area = areas.get(rs.getString("projectid"));
            if (area != null) {
                rows.add(new AgeChange(rs.getString("worker"), area, rs.getBoolean("younger"), Instant.ofEpochMilli(rs.getLong("changed_at")),
                        Instant.ofEpochMilli(rs.getLong("given_at")), Instant.ofEpochMilli(rs.getLong("arrived_at"))));
            }
            return null;
        });
        return rows;
    }

    /** A medicine with any condition that has no age range, such as one on the size of a household, is left out. */
    private List<Ages> ages() {
        List<Ages> known = new ArrayList<>();
        Set<String> other = new HashSet<>();
        hcm.query(CONDITIONS, (rs, n) -> {
            String product = rs.getString("product");
            Ages ages = parse(product, rs.getString("amount"), rs.getString("condition"));
            return ages == null ? other.add(product) : known.add(ages);
        });
        return known.stream().filter(a -> !other.contains(a.product())).toList();
    }

    /** "3<=ageandage<=11" is 3 to 11 months. "3<age" starts at 4. Null when it is anything else. */
    static Ages parse(String product, String amount, String condition) {
        Matcher m = MONTHS.matcher(condition == null ? "" : condition.replaceAll("\\s", ""));
        if (!m.matches()) return null;
        int from = Integer.parseInt(m.group(1)) + ("<".equals(m.group(2)) ? 1 : 0);
        int to = Integer.parseInt(m.group(4)) - ("<".equals(m.group(3)) ? 1 : 0);
        return from > to ? null : new Ages(product, amount, from, to);
    }
}
