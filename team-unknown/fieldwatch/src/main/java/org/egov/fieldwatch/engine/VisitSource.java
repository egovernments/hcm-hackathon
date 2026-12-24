package org.egov.fieldwatch.engine;

import java.sql.Array;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.egov.fieldwatch.checks.Visit;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.stereotype.Component;

/**
 * Reads the records the duplicate check compares: beneficiaries with more than one record, with two products in one record,
 * or registered twice, in one household or again with a new household.
 * It also reads the days before the campaign day, to find what was already recorded earlier in the same cycle.
 * Take-home tablets have the status DELIVERED. They are normal extra records, so they are left out.
 * The field app saves a redose as VISITED. Its code also sets taskType REDOSE, but the real records do not have it.
 */
@Component
public class VisitSource {
    private static final Pattern NUMBER = Pattern.compile("\\d{1,4}");
    private static final Map<String, Visit.Result> RESULTS = Map.of(
            "ADMINISTRATION_SUCCESS", Visit.Result.GIVEN, "BENEFICIARY_REFUSED", Visit.Result.REFUSED,
            "BENEFICIARY_ABSENT", Visit.Result.ABSENT, "BENEFICIARY_REFERRED", Visit.Result.REFERRED,
            "INELIGIBLE", Visit.Result.NOT_ELIGIBLE, "BENEFICIARY_INELIGIBLE", Visit.Result.NOT_ELIGIBLE,
            "VISITED", Visit.Result.GIVEN); // a redose

    private static final String IN_THE_WEEK = """
            t.tenantid = :tenant AND t.clientcreatedby <> '' AND t.projectbeneficiaryclientreferenceid <> ''
                  AND t.status IN ('ADMINISTRATION_SUCCESS', 'BENEFICIARY_REFUSED', 'BENEFICIARY_ABSENT', 'BENEFICIARY_REFERRED',
                                   'INELIGIBLE', 'BENEFICIARY_INELIGIBLE', 'VISITED')
                  AND t.clientcreatedtime >= :day_start - {before} AND t.clientcreatedtime < :day_end
                  AND t.createdtime >= t.clientcreatedtime
                  AND t.createdtime >= :day_start - {before} AND t.createdtime <= :replay_end -- server time, the indexed column
            """; // {before} is fieldwatch.tuning.visit.days-before in milliseconds, set when the source is made

    /** Records of a child id that has more than one, redoses, and records with two products. */
    private static final String REPEATED = """
            WITH task AS (
                SELECT t.id, count(*) OVER (PARTITION BY t.projectbeneficiaryclientreferenceid) AS records, t.clientcreatedtime, t.status
                FROM project_task t WHERE {week}
            ), wanted AS MATERIALIZED (
                SELECT id, NULL::text AS child FROM task WHERE records > 1 OR status = 'VISITED' AND clientcreatedtime >= :day_start
                UNION
                SELECT r.taskid, NULL FROM task_resource r JOIN task ON task.id = r.taskid
                WHERE task.clientcreatedtime >= :day_start
                GROUP BY r.taskid HAVING count(DISTINCT r.productvariantid) > 1
            )
            """.replace("{week}", IN_THE_WEEK);

    // Vowels, h, y and double letters are dropped from each word, so Ravi, Raavi and Rave are alike.
    // A word with fewer than two letters left has to match exactly. Names are only compared here and never selected.
    private static final String NAME_KEY = """
            (SELECT string_agg(CASE WHEN length(short) >= 2 THEN short ELSE word END, ' ' ORDER BY place)
             FROM (SELECT word, place, regexp_replace(regexp_replace(word, '[aeiouyh]', '', 'g'), '(.)\\1+', '\\1', 'g') AS short
                   FROM regexp_split_to_table(lower(concat_ws(' ', givenname, familyname)), '[^[:alpha:]]+')
                        WITH ORDINALITY AS w(word, place) WHERE word <> '') AS words)""";

    /** Records of children registered twice: another child id in the same household, with the same sex, birth date and a like name. */
    private static final String REGISTERED_TWICE = """
            WITH today AS MATERIALIZED (
                SELECT DISTINCT t.projectbeneficiaryclientreferenceid AS child_id
                FROM project_task t WHERE {week} AND t.clientcreatedtime >= :day_start
            ), house AS MATERIALIZED ( -- each household once, or its members are looked up again for every child
                SELECT DISTINCT m.householdclientreferenceid AS household
                FROM today JOIN project_beneficiary p ON p.clientreferenceid = today.child_id
                JOIN household_member m ON m.individualclientreferenceid = p.beneficiaryclientreferenceid
                WHERE m.householdclientreferenceid <> '' AND m.isdeleted IS NOT TRUE
            ), member AS (
                SELECT DISTINCT house.household, i.clientreferenceid AS person, i.gender, i.dateofbirth, i.givenname, i.familyname
                FROM house JOIN household_member m ON m.householdclientreferenceid = house.household AND m.isdeleted IS NOT TRUE
                JOIN individual i ON i.clientreferenceid = m.individualclientreferenceid AND i.isdeleted IS NOT TRUE
                WHERE i.gender IS NOT NULL AND i.dateofbirth IS NOT NULL
            ), alike AS MATERIALIZED (
                SELECT *, count(*) OVER (PARTITION BY household, gender, dateofbirth) AS people FROM member
            ), named AS MATERIALIZED (
                SELECT person, household, gender, dateofbirth, {name} AS name FROM alike WHERE people > 1
            ), registration AS MATERIALIZED (
                SELECT * FROM (SELECT *, count(*) OVER (PARTITION BY household, gender, dateofbirth, name) AS same FROM named
                               WHERE name IS NOT NULL) AS counted WHERE same > 1
            ), wanted AS MATERIALIZED (
                SELECT DISTINCT t.id, concat_ws('|', r.household, r.gender, r.dateofbirth, r.name) AS child
                FROM registration r JOIN project_beneficiary p ON p.beneficiaryclientreferenceid = r.person
                JOIN project_task t ON t.projectbeneficiaryclientreferenceid = p.clientreferenceid AND {week}
            )
            """.replace("{week}", IN_THE_WEEK)
            .replace("{name}", NAME_KEY);

    /**
     * Records of children registered again with a new household id: in the same village, with a like name, the same sex and birth date,
     * and a head of the household with a like name. It does not matter when the households were registered. GPS is not used.
     * The cheap comparisons come first, so names are read for few children only.
     */
    private static final String REGISTERED_IN_TWO_HOUSEHOLDS = """
            WITH seen AS MATERIALIZED (
                SELECT t.projectid, t.projectbeneficiaryclientreferenceid AS child_id, max(t.clientcreatedtime) >= :day_start AS today
                FROM project_task t WHERE {week} GROUP BY 1, 2
            ), registered AS MATERIALIZED (
                SELECT s.projectid, s.child_id, s.today, p.person, i.gender, i.dateofbirth, i.givenname, i.familyname FROM seen s
                CROSS JOIN LATERAL (SELECT beneficiaryclientreferenceid AS person FROM project_beneficiary
                                    WHERE clientreferenceid = s.child_id LIMIT 1) AS p
                CROSS JOIN LATERAL (SELECT gender, dateofbirth, givenname, familyname FROM individual
                                    WHERE clientreferenceid = p.person AND isdeleted IS NOT TRUE LIMIT 1) AS i
                WHERE s.projectid IN (SELECT projectid FROM seen WHERE today) AND i.gender IS NOT NULL AND i.dateofbirth IS NOT NULL
            ), alike AS MATERIALIZED (
                SELECT *, count(*) OVER same AS people, bool_or(today) OVER same AS any_today FROM registered
                WINDOW same AS (PARTITION BY projectid, gender, dateofbirth)
            ), named AS MATERIALIZED (
                SELECT projectid, child_id, person, today, gender, dateofbirth, {name} AS name FROM alike WHERE people > 1 AND any_today
            ), like_name AS MATERIALIZED (
                SELECT *, count(*) OVER (PARTITION BY projectid, gender, dateofbirth, name) AS same FROM named WHERE name IS NOT NULL
            ), headed AS MATERIALIZED (
                SELECT l.*, m.household, h.head FROM like_name l
                CROSS JOIN LATERAL (SELECT householdclientreferenceid AS household FROM household_member
                                    WHERE individualclientreferenceid = l.person AND isdeleted IS NOT TRUE AND isheadofhousehold IS NOT TRUE
                                    ORDER BY 1 LIMIT 1) AS m
                CROSS JOIN LATERAL (SELECT {name} AS head FROM household_member x
                                    JOIN individual i ON i.clientreferenceid = x.individualclientreferenceid AND i.isdeleted IS NOT TRUE
                                    WHERE x.householdclientreferenceid = m.household AND x.isheadofhousehold AND x.isdeleted IS NOT TRUE
                                    ORDER BY 1 LIMIT 1) AS h
                WHERE l.same > 1 AND m.household <> '' AND h.head IS NOT NULL
            ), child AS (
                SELECT projectid, gender, dateofbirth, name, head FROM headed GROUP BY 1, 2, 3, 4, 5
                HAVING count(DISTINCT household) > 1 AND bool_or(today)
            ), wanted AS MATERIALIZED (
                SELECT DISTINCT t.id, concat_ws('|', projectid, h.gender, h.dateofbirth, h.name, h.head) AS child
                FROM child JOIN headed h USING (projectid, gender, dateofbirth, name, head)
                JOIN project_task t USING (projectid) WHERE t.projectbeneficiaryclientreferenceid = h.child_id AND {week}
            )
            """.replace("{week}", IN_THE_WEEK)
            .replace("{name}", NAME_KEY);

    private static final String RECORDS = """
            SELECT {record} AS record, {worker} AS worker, {registration} AS registration, {child} AS child,
                   t.projectid, t.status, t.clientcreatedtime, t.createdtime,
                   extra.round, extra.dose, extra.again, given.variants, given.families
            FROM wanted JOIN project_task t ON t.id = wanted.id
            CROSS JOIN LATERAL (
                SELECT max(f ->> 'value') FILTER (WHERE lower(f ->> 'key') = 'cycleindex') AS round,
                       max(f ->> 'value') FILTER (WHERE lower(f ->> 'key') = 'doseindex') AS dose,
                       coalesce(bool_or(lower(f ->> 'key') = 'readministered' AND lower(f ->> 'value') = 'true'
                                        OR lower(f ->> 'key') = 'tasktype' AND upper(f ->> 'value') = 'REDOSE'), false)
                           OR t.status = 'VISITED' AS again
                FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.additionaldetails::jsonb -> 'fields') = 'array'
                                               THEN t.additionaldetails::jsonb -> 'fields' ELSE '[]'::jsonb END) AS f
            ) extra
            CROSS JOIN LATERAL (
                SELECT array_agg(r.productvariantid ORDER BY r.productvariantid) AS variants,
                       array_agg(CASE WHEN strpos(upper(concat_ws(' ', v.sku, v.variation)), 'SPAQ') > 0
                                      THEN 'SPAQ' ELSE r.productvariantid END ORDER BY r.productvariantid) AS families
                FROM task_resource r LEFT JOIN product_variant v ON v.id = r.productvariantid
                WHERE r.taskid = t.id AND r.productvariantid <> ''
            ) given
            """.replace("{record}", HcmDatabase.hashed("t.id", "T"))
            .replace("{worker}", HcmDatabase.hashed("t.clientcreatedby", "W"))
            .replace("{registration}", HcmDatabase.hashed("t.projectbeneficiaryclientreferenceid", "B"))
            .replace("{child}", HcmDatabase.hashed("wanted.child", "C"));

    private record Row(String record, String child, Visit visit) {}

    private final HcmDatabase hcm;
    private final String before;
    private final PerDay<List<Visit>> visits;

    VisitSource(HcmDatabase hcm, TuningProperties tuning) {
        this.hcm = hcm;
        this.visits = new PerDay<>(hcm);
        this.before = String.valueOf(tuning.visit().daysBefore() * 86_400_000L);
    }

    /** Oldest phone time first. Kept in memory. All of it is read again after new records, because a late one can make an older one a repeat. */
    public List<Visit> visits() {
        return visits.get(this::load);
    }

    private List<Visit> load() {
        Map<String, String> children = new HashMap<>();
        Map<String, Row> all = new HashMap<>();
        Map<String, String> sameAs = new HashMap<>(); // a child registered twice in one household and again in another is one child
        for (String sql : List.of(REGISTERED_IN_TWO_HOUSEHOLDS, REGISTERED_TWICE)) {
            read((sql + RECORDS).replace("{before}", before)).forEach(r -> {
                String known = children.putIfAbsent(r.visit().registrationRef(), r.child());
                if (known != null && !known.equals(r.child())) sameAs.put(r.child(), known);
                all.put(r.record(), r);
            });
        }
        children.replaceAll((registration, child) -> sameAs.getOrDefault(child, child));
        read((REPEATED + RECORDS).replace("{before}", before)).forEach(r -> all.put(r.record(), r)); // a record found by more than one query counts once
        return all.values().stream()
                .sorted(Comparator.comparing((Row r) -> r.visit().occurredAt()).thenComparing(r -> r.visit().arrivedAt())
                        .thenComparing(Row::record))
                .map(r -> sameChild(r.visit(), children.get(r.visit().registrationRef()))).toList();
    }

    private static Visit sameChild(Visit v, String child) {
        return child == null ? v : new Visit(v.workerRef(), child, v.registrationRef(), v.areaPath(), v.result(), v.medicines(),
                v.round(), v.dose(), v.givenAgain(), v.occurredAt(), v.arrivedAt());
    }

    private List<Row> read(String sql) {
        Map<String, String> areas = hcm.areas();
        return hcm.query(sql, (rs, n) -> {
            String area = areas.get(rs.getString("projectid"));
            return area == null ? null : new Row(rs.getString("record"), rs.getString("child"),
                    new Visit(rs.getString("worker"), rs.getString("registration"), rs.getString("registration"), area,
                            RESULTS.get(rs.getString("status")), medicines(rs.getArray("variants"), rs.getArray("families")),
                            number(rs.getString("round")), number(rs.getString("dose")), rs.getBoolean("again"),
                            Instant.ofEpochMilli(rs.getLong("clientcreatedtime")), Instant.ofEpochMilli(rs.getLong("createdtime"))));
        }).stream().filter(Objects::nonNull).toList();
    }

    private static Set<Visit.Medicine> medicines(Array variants, Array families) throws SQLException {
        if (variants == null) return Set.of();
        String[] variant = (String[]) variants.getArray(), family = (String[]) families.getArray();
        Set<Visit.Medicine> found = new HashSet<>();
        for (int i = 0; i < variant.length; i++) found.add(new Visit.Medicine(variant[i], family[i]));
        return Set.copyOf(found);
    }

    /** "01", "1" and "1.0" are all 1. */
    private static Integer number(String text) {
        Matcher m = NUMBER.matcher(text == null ? "" : text);
        return m.find() ? Integer.valueOf(m.group()) : null;
    }
}
