package org.egov.fieldwatch.engine;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Children who got a medicine or an amount that is not meant for their age, such as the tablet for one to five year olds given
 * to a baby. The ages come from the campaign's own project type in HCM ("3<=ageandage<=11" for SPAQ 1, or 4 ml of azithromycin
 * for 5 to 11 months). Birth dates are compared inside HCM's database and never selected: a row only says whether the child was
 * too young or too old, and when.
 */
@Component
public class MedicineSource {
    /** One child given a medicine outside its age range. Holds no child id and no age. */
    public record WrongAge(String workerRef, String areaPath, boolean tooYoung, Instant occurredAt, Instant arrivedAt) {}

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

    // Several rows exist per dose, so each child counts once per worker, like in DeliverySource.
    // An amount the project type does not name is compared with every age the medicine is for.
    private static final String SQL = """
            WITH allowed AS MATERIALIZED (
                SELECT product, amount::numeric AS amount, low::int AS low, high::int AS high
                FROM unnest(:products, :amounts, :low, :high) AS a(product, amount, low, high)
            )
            SELECT DISTINCT ON (worker, child) %s AS worker, projectid, too_young, clientcreatedtime, createdtime FROM (
                SELECT t.worker, t.child, t.projectid, t.clientcreatedtime, t.createdtime, age.months < range.low[1] AS too_young
                FROM unnest(:accounts) AS account(id) CROSS JOIN LATERAL (
                    SELECT id, clientcreatedby AS worker, projectbeneficiaryclientreferenceid AS child, projectid, clientcreatedtime, createdtime
                    FROM project_task
                    WHERE tenantid = :tenant AND createdby = account.id
                      AND createdtime >= :day_start AND createdtime <= :replay_end -- server time, the indexed column
                      AND status = 'ADMINISTRATION_SUCCESS' AND clientcreatedby <> '' AND projectid <> ''
                      AND clientcreatedtime >= :day_start AND clientcreatedtime < :day_end
                      AND createdtime >= clientcreatedtime
                    OFFSET 0) AS t
                JOIN task_resource r ON r.taskid = t.id AND NOT coalesce(r.isdeleted, false)
                JOIN project_beneficiary b ON b.clientreferenceid = t.child
                JOIN individual i ON i.clientreferenceid = b.beneficiaryclientreferenceid AND i.dateofbirth IS NOT NULL
                CROSS JOIN LATERAL (SELECT extract(year FROM a) * 12 + extract(month FROM a) AS months
                    FROM age(to_timestamp(t.clientcreatedtime / 1000) AT TIME ZONE 'UTC', i.dateofbirth::timestamp) AS a) AS age
                CROSS JOIN LATERAL (
                    SELECT array_agg(a.low ORDER BY a.low) AS low, array_agg(a.high ORDER BY a.low) AS high FROM allowed a
                    WHERE a.product = r.productvariantid AND (a.amount = r.quantity
                          OR NOT EXISTS (SELECT 1 FROM allowed n WHERE n.product = a.product AND n.amount = r.quantity))) AS range
                WHERE range.low IS NOT NULL AND NOT EXISTS (SELECT 1 FROM unnest(range.low, range.high) AS one(low, high)
                                  WHERE age.months BETWEEN one.low - :tolerance::int AND one.high + :tolerance::int)
            ) AS wrong
            ORDER BY worker, child, clientcreatedtime, createdtime
            """.formatted(HcmDatabase.hashed("worker", "W"));
    private static final int GROUP = 500;

    private static final Logger log = LoggerFactory.getLogger(MedicineSource.class);

    private final HcmDatabase hcm;
    private final Map<Integer, List<WrongAge>> found = new HashMap<>();

    MedicineSource(HcmDatabase hcm) {
        this.hcm = hcm;
    }

    /** Birth dates are often estimates, so a child may be this many months outside the range. Read once per tolerance. */
    public synchronized List<WrongAge> wrongAges(int toleranceMonths) {
        List<WrongAge> known = found.get(toleranceMonths);
        if (known == null) found.put(toleranceMonths, known = List.copyOf(load(toleranceMonths)));
        return known;
    }

    private List<WrongAge> load(int tolerance) {
        List<Ages> ages = ages();
        if (ages.isEmpty()) {
            log.info("No medicine of this campaign has an age range in HCM, so ages are not checked");
            return List.of();
        }
        Map<String, String> areas = hcm.areas();
        Map<String, Object> ranges = Map.of("tolerance", tolerance,
                "products", ages.stream().map(Ages::product).toArray(String[]::new),
                "amounts", ages.stream().map(Ages::amount).toArray(String[]::new),
                "low", ages.stream().map(a -> String.valueOf(a.from())).toArray(String[]::new),
                "high", ages.stream().map(a -> String.valueOf(a.to())).toArray(String[]::new));
        List<WrongAge> rows = new ArrayList<>();
        hcm.queryByAccount(SQL, GROUP, ranges, (rs, n) -> {
            String area = areas.get(rs.getString("projectid"));
            if (area != null) {
                rows.add(new WrongAge(rs.getString("worker"), area, rs.getBoolean("too_young"),
                        Instant.ofEpochMilli(rs.getLong("clientcreatedtime")), Instant.ofEpochMilli(rs.getLong("createdtime"))));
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
