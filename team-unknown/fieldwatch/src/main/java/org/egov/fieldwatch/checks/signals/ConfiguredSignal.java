package org.egov.fieldwatch.checks.signals;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.cfg.JsonNodeFeature;
import com.fasterxml.jackson.databind.json.JsonMapper;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Measure;
import org.egov.fieldwatch.checks.Reading;
import org.egov.fieldwatch.checks.Signal;
import org.egov.fieldwatch.checks.SignalInfo;
import org.egov.fieldwatch.checks.SignalInput;
import org.egov.fieldwatch.config.Limits;
import org.egov.fieldwatch.engine.HcmDatabase;
import org.egov.fieldwatch.engine.Window;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * Runs any signal file. This class knows no check: the file's read part gets rows from HCM once, and its measure part turns them
 * into readings each time the rule runs. That second part runs in our own database, so it puts no load on HCM's.
 */
@Slf4j
public class ConfiguredSignal implements Signal {
    private static final ObjectMapper JSON = JsonMapper.builder().enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
            .disable(JsonNodeFeature.STRIP_TRAILING_BIGDECIMAL_ZEROES).build();
    private static final Pattern WORKER_REF = Pattern.compile("W-[0-9A-F]{10}");
    /** The rule that runs, and the last preview with other settings. */

    private final SignalFile file;
    private final SignalInfo info;
    private final HcmDatabase hcm;
    private final JdbcClient own;
    /** Rows as JSON lists by the name of the read, for the last settings used. */
    private final Map<Map<String, Object>, Kept> kept = new LinkedHashMap<>(4, 0.75f, true);

    /** @param until the server time up to which an analysis on demand read them, or null */
    private record Kept(Map<String, String> rows, Instant until) {}

    public ConfiguredSignal(SignalFile file, HcmDatabase hcm, JdbcClient own) {
        this.file = file;
        this.info = file.info();
        this.hcm = hcm;
        this.own = own;
    }

    @Override
    public SignalInfo info() {
        return info;
    }

    @Override
    public Integer hoursAfterDay() {
        return file.hoursAfterDay();
    }

    @Override
    public List<Reading> read(SignalInput in) {
        Instant from = file.hoursAfterDay() == null ? in.dayStart() : in.dayEnd().plus(Duration.ofHours(file.hoursAfterDay()));
        if (in.now().isBefore(from)) return List.of();
        Map<String, Object> settings = new HashMap<>(file.settings());
        info.params().forEach(p -> settings.put(p.name(), p.isFlag() ? in.flag(p.name()) : in.number(p.name())));
        Map<String, String> rows = rows(settings, from);
        if (rows.isEmpty()) return List.of();

        Map<String, Object> values = new HashMap<>(settings);
        values.putAll(rows);
        values.put("now", in.now().toEpochMilli());
        values.put("day_end", in.dayEnd().toEpochMilli());
        if (SignalFile.used(file.measure()).contains("delivered")) values.put("delivered", delivered(in));
        return own.sql(HcmDatabase.asJson(file.measure())).params(values).query(String.class).list().stream().map(row -> reading(row, in)).toList();
    }

    @Override
    public Map<String, Object> compare(Hit hit, List<Hit> all) {
        return file.overLimitAs() == null ? Map.of() : Map.of(file.overLimitAs(), hit.readings());
    }

    /** The rows of every read, by name. Empty when a required read found nothing. Read once for the same settings and campaign day,
     * but an analysis on demand adds what is new, as long as the signal measures while the records arrive. */
    synchronized Map<String, String> rows(Map<String, Object> settings, Instant from) {
        Map<String, Object> used = settings.entrySet().stream().filter(s -> file.read().stream().anyMatch(r -> SignalFile.used(r.sql()).contains(s.getKey())))
                .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue, (a, b) -> a, HashMap::new));
        used.put("campaign_day", hcm.day());
        Kept before = kept.get(used);
        Window window = hcm.window();
        if (before != null && (window == null || file.hoursAfterDay() != null || window.until().equals(before.until()))) return before.rows();
        boolean follows = before != null && window.follows(before.until());
        Map<String, String> rows = follows && !window.changed() ? before.rows() : load(used, from, follows ? before.rows() : Map.of());
        if (before == null && kept.size() >= Limits.current().checks().signalDaysKept()) kept.remove(kept.keySet().iterator().next());
        kept.put(used, new Kept(rows, window == null ? null : window.until()));
        return rows;
    }

    /** @param before the rows of an earlier analysis: of a read by account only the workers with new records are read again. Empty: there are none */
    private Map<String, String> load(Map<String, Object> settings, Instant from, Map<String, String> before) {
        List<Map.Entry<String, String>> areas = List.copyOf(hcm.areas().entrySet());
        Map<String, Object> values = new HashMap<>(settings);
        values.put("projects", areas.stream().map(Map.Entry::getKey).toArray(String[]::new));
        values.put("area_paths", areas.stream().map(Map.Entry::getValue).toArray(String[]::new));
        values.put("measured_from", from.toEpochMilli());
        Map<String, String> rows = new HashMap<>();
        for (SignalFile.Read read : file.read()) {
            int accounts = read.accountsPerQuery() == null ? HcmDatabase.ALL : read.accountsPerQuery();
            List<String> old = read.sql().contains(":accounts") ? byWorker(before.get(read.name())) : null;
            List<String> found = old == null ? hcm.rows(read.sql(), accounts, values)
                    : hcm.window().join(old, hcm.onlyChanged(() -> hcm.rows(read.sql(), accounts, values)), row -> parse(row).path("worker").textValue());
            if (found.isEmpty() && read.required()) {
                log.info("{}: this campaign has no {} in HCM, so there is nothing to measure", file.code(), read.name());
                return Map.of();
            }
            rows.put(read.name(), "[" + String.join(",", found) + "]");
            values.put(read.name(), rows.get(read.name()));
        }
        return rows;
    }

    /** The rows one by one, or null when there are none yet or one of them is not about a worker. */
    private List<String> byWorker(String rows) {
        if (rows == null) return null;
        List<String> found = new ArrayList<>();
        for (JsonNode row : parse(rows)) {
            if (!row.path("worker").isTextual()) return null;
            found.add(row.toString());
        }
        return found;
    }

    /** How many deliveries of each worker had arrived, the same ones every other rule sees. */
    private static String delivered(SignalInput in) {
        return in.arrived().stream().collect(Collectors.groupingBy(Delivery::workerRef, Collectors.counting())).entrySet().stream()
                .map(w -> "{\"worker\":\"" + w.getKey() + "\",\"deliveries\":" + w.getValue() + "}").collect(Collectors.joining(",", "[", "]"));
    }

    private Reading reading(String json, SignalInput in) {
        JsonNode row = parse(json);
        String worker = row.path("worker").textValue(), area = row.path("area").textValue();
        if (worker != null && !WORKER_REF.matcher(worker).matches()) throw new IllegalStateException(file.code() + " gives a worker without worker_ref()");
        if (worker == null && area == null) throw new IllegalStateException(file.code() + " gives a row without a worker or an area");
        Map<String, Measure> metrics = new HashMap<>();
        for (SignalInfo.Metric metric : info.metrics()) {
            JsonNode value = row.path(metric.name());
            if (value.isNumber()) metrics.put(metric.name(), measure(value.decimalValue(), row.path(metric.name() + "_steps")));
        }
        return Reading.builder().workerRef(worker).areaPath(area).day(in.day()).at(row.path("at").isNumber() ? Instant.ofEpochMilli(row.get("at").longValue()) : null)
                .metrics(metrics).evidence(evidence(row.path("evidence"))).build();
    }

    private static Measure measure(BigDecimal value, JsonNode steps) {
        List<Measure.Step> list = new ArrayList<>();
        steps.forEach(s -> list.add(new Measure.Step(Instant.ofEpochMilli(s.get("at").longValue()), s.get("area").textValue())));
        return new Measure(value, value, list, Map.of());
    }

    /** A number whose name ends in _at is a time in milliseconds. The flag shows it as a time. */
    private static Map<String, Object> evidence(JsonNode node) {
        Map<String, Object> evidence = new LinkedHashMap<>();
        if (node.isObject()) evidence.putAll(JSON.convertValue(node, new TypeReference<Map<String, Object>>() {}));
        evidence.replaceAll((name, value) -> name.endsWith("_at") && value instanceof Number ms ? Instant.ofEpochMilli(ms.longValue()).toString() : value);
        return evidence;
    }

    private static JsonNode parse(String json) {
        try {
            return JSON.readTree(json);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Postgres gave a row that is not JSON", e);
        }
    }
}
