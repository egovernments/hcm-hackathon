package org.egov.fieldwatch.checks.signals;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.egov.fieldwatch.checks.SignalInfo;
import org.egov.fieldwatch.checks.Subject;

/**
 * One file in resources/signals: what is measured, with which settings, and the SQL that does it. ConfiguredSignal runs it.
 *
 * @param hoursAfterDay measured once, this many hours after the campaign day. Missing: measured while the records arrive
 * @param params        settings a rule may change, within their range
 * @param settings      fixed values of the measurement. A rule cannot change them
 * @param read          SELECTs on HCM's database, in this order. Each can use the rows of those before it. Read once and kept
 * @param measure       one SELECT over the rows that were read. It gives one row for each reading and runs in our own database
 * @param overLimitAs   name in the evidence for how many readings of the same worker or area were over the limit
 */
public record SignalFile(String code, String description, Subject subject, Integer hoursAfterDay, List<SignalInfo.Param> params,
                         List<SignalInfo.Metric> metrics, Map<String, Object> settings, List<Read> read, String measure, String overLimitAs) {
    /**
     * @param accountsPerQuery for SQL with :accounts, how many accounts are read at a time. Missing: all at once
     * @param required         without a row here there is nothing to measure, so the rest is not read
     */
    public record Read(String name, Integer accountsPerQuery, boolean required, String sql) {}

    private static final Pattern NAME = Pattern.compile("[a-z][a-z0-9_]*");
    private static final Pattern USED = Pattern.compile("(?<![:\\w]):([a-z][a-z0-9_]*)");
    private static final Set<String> FOR_READ = Set.of("tenant", "campaign", "salt", "day_start", "day_end", "replay_end", "measured_from",
            "accounts", "projects", "area_paths");
    private static final Set<String> FOR_MEASURE = Set.of("day_end", "now", "delivered");

    public SignalFile {
        params = params == null ? List.of() : params;
        metrics = metrics == null ? List.of() : metrics;
        settings = settings == null ? Map.of() : settings;
        read = read == null ? List.of() : read;
    }

    SignalInfo info() {
        return new SignalInfo(code, description, subject, params, metrics);
    }

    /** The SQL without its comments and texts. */
    private static String bare(String sql) {
        return sql.replaceAll("--[^\n]*", "").replaceAll("'[^']*'", "''");
    }

    /** The values this SQL uses, such as :tenant. */
    static Set<String> used(String sql) {
        Set<String> names = new HashSet<>();
        Matcher found = USED.matcher(bare(sql));
        while (found.find()) names.add(found.group(1));
        return names;
    }

    /** What is wrong with one SELECT that may use only these values. Empty when it can run. */
    public static List<String> problemsOf(String sql, Set<String> values) {
        List<String> problems = new ArrayList<>();
        sql(problems, "sql", sql, values, Set.of());
        return problems;
    }

    /** What is wrong with the file. Empty when it can run. */
    List<String> problems() {
        List<String> problems = new ArrayList<>();
        if (code == null || !NAME.matcher(code).matches()) problems.add("code must be a name such as worker_spots");
        if (blank(description)) problems.add("description is missing");
        if (subject == null) problems.add("subject must be WORKER or AREA");
        if (metrics.isEmpty()) problems.add("metrics is missing");
        if (read.isEmpty()) problems.add("read is missing");
        for (SignalInfo.Param p : params) {
            boolean fits = p.isFlag() || p.defaultValue() instanceof Integer value && value >= p.min() && value <= p.max();
            if (!fits) problems.add("The default of " + p.name() + " must be a whole number from " + p.min() + " to " + p.max());
        }
        Set<String> own = new HashSet<>();
        params.forEach(p -> name(problems, own, p.name()));
        settings.keySet().forEach(name -> name(problems, own, name));
        for (Read r : read) {
            sql(problems, "read " + r.name(), r.sql(), FOR_READ, own);
            name(problems, own, r.name());
        }
        sql(problems, "measure", measure, FOR_MEASURE, own);
        for (SignalInfo.Metric m : metrics) {
            if (!blank(measure) && !Pattern.compile("\\b" + m.name() + "\\b").matcher(measure).find()) problems.add("measure does not give " + m.name());
        }
        return problems;
    }

    private static void name(List<String> problems, Set<String> own, String name) {
        if (name == null || !NAME.matcher(name).matches()) {
            problems.add(name + " is not a name such as days_back");
        } else if (FOR_READ.contains(name) || FOR_MEASURE.contains(name) || !own.add(name)) {
            problems.add("The name " + name + " is used twice");
        }
    }

    private static void sql(List<String> problems, String where, String sql, Set<String> given, Set<String> own) {
        if (blank(sql)) {
            problems.add(where + " has no SQL");
            return;
        }
        if (bare(sql).contains(";")) problems.add(where + " must be one SELECT, without a semicolon");
        used(sql).stream().filter(name -> !given.contains(name) && !own.contains(name)).sorted()
                .forEach(name -> problems.add(where + " uses :" + name + ", which has no value there"));
    }

    private static boolean blank(String text) {
        return text == null || text.isBlank();
    }
}
