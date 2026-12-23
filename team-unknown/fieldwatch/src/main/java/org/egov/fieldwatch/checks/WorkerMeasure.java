package org.egov.fieldwatch.checks;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The building blocks of patterns.yaml. Each gives one number for one worker's day, from its deliveries in order of time.
 * A new pattern or rule only names a block and its values. Only a new kind of block needs code.
 */
enum WorkerMeasure {
    DELIVERIES {
        @Override
        int of(List<Delivery> day, Rule rule, ZoneId zone) {
            return day.size();
        }
    },
    AREAS {
        @Override
        int of(List<Delivery> day, Rule rule, ZoneId zone) {
            return (int) day.stream().map(Delivery::areaPath).distinct().count();
        }
    },
    SPAN_HOURS {
        @Override
        int of(List<Delivery> day, Rule rule, ZoneId zone) {
            return (int) Duration.between(day.get(0).occurredAt(), day.get(day.size() - 1).occurredAt()).toHours();
        }
    },
    LONGEST_GAP_MINUTES {
        @Override
        int of(List<Delivery> day, Rule rule, ZoneId zone) {
            long longest = 0;
            for (int i = 1; i < day.size(); i++) longest = Math.max(longest, seconds(day, i));
            return (int) (longest / 60);
        }
    },
    EVEN_GAPS_PCT {
        @Override
        int of(List<Delivery> day, Rule rule, ZoneId zone) {
            if (day.size() < 3) return 0;
            int same = 0;
            for (int i = 2; i < day.size(); i++) {
                long gap = seconds(day, i);
                if (gap > 0 && gap == seconds(day, i - 1)) same++;
            }
            return 100 * same / (day.size() - 2);
        }
    },
    MOST_IN_WINDOW("window_minutes") {
        @Override
        int of(List<Delivery> day, Rule rule, ZoneId zone) {
            Duration window = Duration.ofMinutes(rule.intParam("window_minutes"));
            int most = 0;
            int from = 0;
            for (int i = 0; i < day.size(); i++) {
                while (!day.get(from).occurredAt().plus(window).isAfter(day.get(i).occurredAt())) from++;
                most = Math.max(most, i - from + 1);
            }
            return most;
        }
    },
    LAST_WINDOW_PCT("window_minutes") {
        @Override
        int of(List<Delivery> day, Rule rule, ZoneId zone) {
            Instant from = day.get(day.size() - 1).occurredAt().minus(Duration.ofMinutes(rule.intParam("window_minutes")));
            return percent(day.stream().filter(d -> !d.occurredAt().isBefore(from)).count(), day);
        }
    },
    BETWEEN_HOURS_PCT("from_hour", "to_hour") {
        @Override
        int of(List<Delivery> day, Rule rule, ZoneId zone) {
            int from = rule.intParam("from_hour");
            int to = rule.intParam("to_hour");
            return percent(day.stream().mapToInt(d -> d.occurredAt().atZone(zone).getHour()).filter(h -> h >= from && h < to).count(), day);
        }
    };

    private final List<String> needs;

    WorkerMeasure(String... needs) {
        this.needs = List.of(needs);
    }

    /** @param day at least one delivery, in order of time */
    abstract int of(List<Delivery> day, Rule rule, ZoneId zone);

    /** The block a rule names. Says what is wrong with the rule when it cannot run. */
    static WorkerMeasure in(Rule rule) {
        Map<String, Object> params = rule.params() == null ? Map.of() : rule.params();
        WorkerMeasure measure;
        try {
            measure = valueOf(String.valueOf(params.get("measure")).toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("Rule " + rule.id() + " has an unknown measure: " + params.get("measure"), e);
        }
        for (String name : measure.needs) {
            if (!(params.get(name) instanceof Number n) || n.intValue() < 0 || name.equals("window_minutes") && n.intValue() == 0) {
                throw new IllegalStateException("Rule " + rule.id() + " needs a number for " + name);
            }
        }
        return measure;
    }

    private static long seconds(List<Delivery> day, int i) {
        return Duration.between(day.get(i - 1).occurredAt(), day.get(i).occurredAt()).toSeconds();
    }

    private static int percent(long part, List<Delivery> day) {
        return (int) (100 * part / day.size());
    }
}
