package org.egov.fieldwatch.checks;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.config.Limits;
import org.springframework.stereotype.Component;

/** Says what is wrong with a rule before it can run: a wrong name, a limit out of range, a text that cannot be filled in. */
@Component
@RequiredArgsConstructor
public class RuleValidator {
    private static final Pattern ID = Pattern.compile("R-[A-Z]{2,12}-\\d{2}");
    private static final Pattern PLACEHOLDER = Pattern.compile("\\{([^}]*)}");

    private final RuleRunner runner;

    /** Empty when the rule can run. */
    public List<String> problems(Rule rule) {
        List<String> problems = new ArrayList<>();
        if (rule.id() == null || !ID.matcher(rule.id()).matches()) problems.add("id must look like R-RATE-01");
        if (rule.severity() == null || !Set.of("high", "medium", "low").contains(rule.severity())) problems.add("severity must be high, medium or low");
        text(problems, "title", rule.title(), Limits.current().checks().ruleMaxTitle());
        text(problems, "explanation", rule.explanation(), Limits.current().checks().ruleMaxText());
        text(problems, "innocentReason", rule.innocentReason(), Limits.current().checks().ruleMaxText());
        SignalInfo signal = runner.signals().stream().map(Signal::info).filter(s -> s.code().equals(rule.signal())).findFirst().orElse(null);
        if (signal == null) {
            problems.add("There is no signal named " + rule.signal());
            return problems;
        }
        params(problems, rule, signal);
        conditions(problems, rule, signal);
        areaLimits(problems, rule, signal);
        placeholders(problems, rule);
        return problems;
    }

    private static void text(List<String> problems, String field, String value, int max) {
        if (value == null || value.isBlank()) {
            problems.add(field + " is missing");
        } else if (value.length() > max) {
            problems.add(field + " is longer than " + max + " characters");
        }
    }

    private static void params(List<String> problems, Rule rule, SignalInfo signal) {
        Map<String, SignalInfo.Param> known = signal.params().stream().collect(Collectors.toMap(SignalInfo.Param::name, p -> p));
        rule.params().forEach((name, value) -> {
            SignalInfo.Param param = known.get(name);
            if (param == null) {
                problems.add(signal.code() + " has no parameter named " + name);
            } else if (param.isFlag() ? !(value instanceof Boolean) : !wholeNumber(value, param.min(), param.max())) {
                problems.add(name + (param.isFlag() ? " must be true or false" : " must be a whole number from " + param.min() + " to " + param.max()));
            }
        });
    }

    private static boolean wholeNumber(Object value, int min, int max) {
        return (value instanceof Integer || value instanceof Long) && ((Number) value).longValue() >= min && ((Number) value).longValue() <= max;
    }

    private static void conditions(List<String> problems, Rule rule, SignalInfo signal) {
        if (rule.when().isEmpty()) problems.add("when needs at least one condition");
        if (rule.skipWhen().stream().anyMatch(group -> group == null || group.isEmpty())) {
            problems.add("A group in skipWhen has no condition");
            return;
        }
        Map<String, SignalInfo.Metric> known = signal.metrics().stream().collect(Collectors.toMap(SignalInfo.Metric::name, m -> m));
        List<Condition> all = new ArrayList<>(rule.when());
        rule.skipWhen().forEach(all::addAll);
        for (Condition c : all) {
            SignalInfo.Metric metric = c == null || c.metric() == null ? null : known.get(c.metric());
            if (c == null) {
                problems.add("A condition is empty");
            } else if (metric == null) {
                problems.add(signal.code() + " does not measure " + c.metric());
            } else if (c.op() == null) {
                problems.add("The condition on " + c.metric() + " needs op: GT, GTE, LT or LTE");
            } else if (c.limit() == null || c.limit().compareTo(BigDecimal.valueOf(metric.min())) < 0 || c.limit().compareTo(BigDecimal.valueOf(metric.max())) > 0) {
                problems.add("The limit of " + c.metric() + " must be from " + metric.min() + " to " + metric.max());
            }
        }
    }

    private static void areaLimits(List<String> problems, Rule rule, SignalInfo signal) {
        Map<String, SignalInfo.Metric> known = signal.metrics().stream().collect(Collectors.toMap(SignalInfo.Metric::name, m -> m));
        Set<String> seen = new HashSet<>();
        for (AreaLimit a : rule.areaLimits()) {
            if (a == null || a.area() == null || a.area().isBlank() || !a.area().endsWith("/")) {
                problems.add("An area limit needs an area path that ends with /");
                continue;
            }
            if (a.area().length() > Limits.current().checks().ruleMaxText() || !isAreaPath(a.area())) {
                problems.add("The area path of an area limit has letters, digits, - and _ only, between /, and is at most "
                        + Limits.current().checks().ruleMaxText() + " characters");
                continue;
            }
            Condition c = a.condition() >= 0 && a.condition() < rule.when().size() ? rule.when().get(a.condition()) : null;
            SignalInfo.Metric metric = c == null || c.metric() == null ? null : known.get(c.metric());
            if (c == null) {
                problems.add("The area limit for " + a.area() + " names condition " + a.condition() + ", but when has " + rule.when().size());
            } else if (metric != null && (a.limit() == null || a.limit().compareTo(BigDecimal.valueOf(metric.min())) < 0
                    || a.limit().compareTo(BigDecimal.valueOf(metric.max())) > 0)) {
                problems.add("The area limit of " + c.metric() + " for " + a.area() + " must be from " + metric.min() + " to " + metric.max());
            }
            if (a.spotCheckEvery() < 0) problems.add("spotCheckEvery of the area limit for " + a.area() + " cannot be below 0");
            if (!seen.add(a.area() + "|" + a.condition())) problems.add("Two area limits for " + a.area() + " and the same condition");
        }
    }

    /** Area codes as HCM writes them, each followed by /. Checked character by character, so no input can make it slow. */
    static boolean isAreaPath(String path) {
        if (path.isEmpty() || path.charAt(0) == '/' || !path.endsWith("/") || path.contains("//")) return false;
        for (int i = 0; i < path.length(); i++) {
            char c = path.charAt(i);
            if (!(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '.' || c == '-' || c == '/')) return false;
        }
        return true;
    }

    private static void placeholders(List<String> problems, Rule rule) {
        Set<String> known = new HashSet<>(rule.params().keySet());
        known.addAll(List.of("measured", "threshold"));
        rule.when().stream().filter(Objects::nonNull).forEach(c -> known.add(c.metric()));
        Matcher found = PLACEHOLDER.matcher(rule.explanation() == null ? "" : rule.explanation());
        while (found.find()) {
            if (!known.contains(found.group(1))) problems.add("The explanation cannot fill in {" + found.group(1) + "}");
        }
    }
}
