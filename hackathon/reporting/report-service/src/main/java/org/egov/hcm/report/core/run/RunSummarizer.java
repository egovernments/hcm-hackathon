package org.egov.hcm.report.core.run;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.egov.hcm.report.core.config.TemplateCatalog.AlertOp;
import org.egov.hcm.report.core.config.TemplateCatalog.AlertRule;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.Measure;
import org.egov.hcm.report.core.config.TemplateCatalog.MeasureOp;
import org.egov.hcm.report.core.config.TemplateCatalog.Operand;
import org.egov.hcm.report.core.config.TemplateCatalog.Template;
import org.egov.hcm.report.core.query.OutputColumn;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.SpecColumn;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.model.RunSummary;
import org.egov.hcm.report.model.RunSummary.SourceEnum;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

final class RunSummarizer {

    static final int MAX_LENGTH = 1200;

    private static final String PREFIX = "HCM_REPORT_SUMMARY_";
    static final Map<String, String> PATTERNS = Map.ofEntries(
            Map.entry(PREFIX + "EMPTY", "No data matched the report."),
            Map.entry(PREFIX + "ROWS", "Rows in the report: {rows}."),
            Map.entry(PREFIX + "CYCLE", "The figures below are for cycle {cycle}."),
            Map.entry(PREFIX + "FILTERED", "Only the rows that pass the filter on the figures are counted."),
            Map.entry(PREFIX + "OVERALL", "{measure} is {value} overall."),
            Map.entry(PREFIX + "THRESHOLD", "Rows with {measure} {comparison} {limit}: {count} of {total}."),
            Map.entry(PREFIX + "LOWEST", "Lowest is {place} at {value}."),
            Map.entry(PREFIX + "HIGHEST", "Highest is {place} at {value}."),
            Map.entry(PREFIX + "GAP", "The largest gap between {planned} and {done} is {value}, in {place}."),
            Map.entry(PREFIX + "OUTLIERS", "Areas with {measure} far from the rest: {count} of {total}."),
            Map.entry(PREFIX + "TREND", "{measure} was {first} in cycle {firstCycle} and {last} in cycle {lastCycle}."),
            Map.entry(PREFIX + "LT", "below"),
            Map.entry(PREFIX + "LE", "at or below"),
            Map.entry(PREFIX + "GT", "above"),
            Map.entry(PREFIX + "GE", "at or above"),
            Map.entry(PREFIX + "EQ", "equal to"));

    private static final int OUTLIER_MIN_VALUES = 8;
    private static final int OUTLIER_MAX_VALUES = 10_000;

    private static final Logger log = LoggerFactory.getLogger(RunSummarizer.class);
    private static final Pattern PLACEHOLDER = Pattern.compile("\\{(\\w+)}");
    private static final String CYCLE = "cycle";

    private record Reader(OutputColumn measure, OutputColumn cycle, OutputColumn place, MeasureOp op,
            List<OutputColumn> numerator, List<OutputColumn> denominator, BigDecimal scale, boolean filtered) {
    }

    private record Extreme(BigDecimal value, String place, boolean tied) {
    }

    private static final class Figures {
        long rows;
        long crossing;
        long valued;
        BigDecimal numerator = BigDecimal.ZERO;
        BigDecimal denominator = BigDecimal.ZERO;
        boolean incomplete;
        Extreme lowest;
        Extreme highest;
        Extreme gap;
        final List<Double> values = new ArrayList<>();
    }

    private final UUID run;
    private final String measureKey;
    private final AlertRule alert;
    private final Set<String> notAdditive;
    private final int maxCycles;
    private final TreeMap<BigDecimal, Figures> cycles = new TreeMap<>();
    private String sheetKey;
    private Reader reader;
    private boolean active;
    private boolean unusable;
    private boolean failed;

    RunSummarizer(UUID run, Template template, Set<String> notAdditive, int maxCycles) {
        this.run = run;
        this.measureKey = template == null || template.insights() == null || template.insights().isEmpty() ? null
                : template.insights().getFirst().measure();
        this.alert = template == null || template.alerts() == null ? null
                : template.alerts().stream().filter(a -> a.measure().equals(measureKey)).findFirst().orElse(null);
        this.notAdditive = notAdditive;
        this.maxCycles = maxCycles;
    }

    void sheet(ResolvedSheet sheet, List<OutputColumn> columns) {
        guarded(() -> {
            Reader found = sheetKey == null || sheetKey.equals(sheet.key()) ? reader(sheet, columns) : null;
            active = found != null;
            if (active) {
                sheetKey = sheet.key();
                reader = found;
            }
        });
    }

    void row(Map<String, Object> row) {
        if (active && !unusable && !failed) {
            guarded(() -> add(row));
        }
    }

    Optional<RunSummary> summary(long rows, Map<String, String> labels) {
        RunSummary[] summary = new RunSummary[1];
        guarded(() -> summary[0] = new RunSummary(text(rows, labels), SourceEnum.TEMPLATE));
        return failed ? Optional.empty() : Optional.of(summary[0]);
    }

    private void guarded(Runnable step) {
        if (failed) {
            return;
        }
        try {
            step.run();
        } catch (RuntimeException e) {
            failed = true;
            log.warn("run={} summary left out cause={}", run, e.getClass().getSimpleName());
        }
    }

    private Reader reader(ResolvedSheet sheet, List<OutputColumn> columns) {
        Measure measure = measureKey == null || sheet.layout() == Layout.LIST ? null
                : sheet.column(measureKey).map(SpecColumn::measure).orElse(null);
        OutputColumn value = plain(columns, measureKey);
        if (measure == null || value == null || measure.of().stream().flatMap(of -> of.keys().stream()).anyMatch(notAdditive::contains)) {
            return null;
        }
        OutputColumn cycle = null;
        if (sheet.column(CYCLE).isPresent()) {
            cycle = plain(columns, CYCLE);
            if (cycle == null || !sheet.groupBy().contains(CYCLE)) {
                return null;
            }
        }
        boolean ratio = measure.op() == MeasureOp.RATIO;
        return new Reader(value, cycle, place(sheet, columns), measure.op(),
                ratio ? operand(measure.of().getFirst(), columns) : null, ratio ? operand(measure.of().getLast(), columns) : null,
                measure.scale() == null ? BigDecimal.ONE : measure.scale(), sheet.rowFilter() != null);
    }

    private static OutputColumn plain(List<OutputColumn> columns, String key) {
        List<OutputColumn> found = columns.stream().filter(c -> c.code().equals(key)).toList();
        OutputColumn only = found.size() == 1 ? found.getFirst() : null;
        return only == null || only.hidden() || only.personalData() != null || only.repeatValue() != null ? null : only;
    }

    private static List<OutputColumn> operand(Operand operand, List<OutputColumn> columns) {
        List<OutputColumn> found = operand.keys().stream().map(key -> plain(columns, key)).toList();
        return found.isEmpty() || found.contains(null) ? null : found;
    }

    private static OutputColumn place(ResolvedSheet sheet, List<OutputColumn> columns) {
        boolean onePlacePerRow = sheet.groupBy().contains(SpecResolver.BOUNDARY)
                && Set.of(SpecResolver.BOUNDARY, CYCLE).containsAll(sheet.groupBy())
                && columns.stream().noneMatch(OutputColumn::hidden);
        return !onePlacePerRow ? null : columns.stream()
                .filter(c -> c.code().equals(SpecResolver.BOUNDARY) && c.personalData() == null).reduce((a, b) -> b).orElse(null);
    }

    private void add(Map<String, Object> row) {
        BigDecimal cycle = reader.cycle() == null ? BigDecimal.ZERO : number(row, reader.cycle());
        if (cycle == null || !cycles.containsKey(cycle) && cycles.size() == maxCycles) {
            unusable = true;
            cycles.clear();
            return;
        }
        Figures figures = cycles.computeIfAbsent(cycle, key -> new Figures());
        figures.rows++;
        BigDecimal value = number(row, reader.measure());
        if (reader.op() == MeasureOp.SUM && value != null) {
            figures.numerator = figures.numerator.add(value);
        } else if (reader.numerator() != null && reader.denominator() != null) {
            BigDecimal numerator = sum(row, reader.numerator());
            BigDecimal denominator = sum(row, reader.denominator());
            figures.numerator = figures.numerator.add(numerator);
            figures.denominator = figures.denominator.add(denominator);
            figures.incomplete |= value == null && (numerator.signum() != 0 || denominator.signum() != 0);
        }
        if (value == null) {
            return;
        }
        figures.valued++;
        if (alert != null && crosses(value.compareTo(alert.value()), alert.op())) {
            figures.crossing++;
        }
        if (reader.place() != null) {
            Object code = row.get(reader.place().alias());
            String place = code == null ? null : code.toString();
            figures.lowest = extreme(figures.lowest, value, place, -1);
            figures.highest = extreme(figures.highest, value, place, 1);
            if (measuresGap()) {
                BigDecimal gap = sum(row, reader.denominator()).subtract(sum(row, reader.numerator()));
                figures.gap = extreme(figures.gap, gap, place, 1);
            }
            if (figures.values.size() <= OUTLIER_MAX_VALUES) {
                figures.values.add(value.doubleValue());
            }
        }
    }

    private boolean measuresGap() {
        return reader.op() == MeasureOp.RATIO && alert != null && (alert.op() == AlertOp.LT || alert.op() == AlertOp.LE)
                && reader.numerator() != null && reader.numerator().size() == 1
                && reader.denominator() != null && reader.denominator().size() == 1;
    }

    private static long outliers(List<Double> values) {
        if (values.size() < OUTLIER_MIN_VALUES || values.size() > OUTLIER_MAX_VALUES) {
            return 0;
        }
        List<Double> sorted = values.stream().sorted().toList();
        double low = quartile(sorted, 0.25);
        double high = quartile(sorted, 0.75);
        double reach = 1.5 * (high - low);
        return reach == 0 ? 0 : sorted.stream().filter(value -> value < low - reach || value > high + reach).count();
    }

    private static double quartile(List<Double> sorted, double share) {
        double at = share * (sorted.size() - 1);
        double below = sorted.get((int) Math.floor(at));
        return below + (sorted.get((int) Math.ceil(at)) - below) * (at - Math.floor(at));
    }

    private static Extreme extreme(Extreme known, BigDecimal value, String place, int direction) {
        int order = known == null ? direction : value.compareTo(known.value());
        return order == 0 ? new Extreme(known.value(), known.place(), true)
                : order == direction ? new Extreme(value, place, false) : known;
    }

    private static boolean crosses(int order, AlertOp op) {
        return switch (op) {
            case LT -> order < 0;
            case LE -> order <= 0;
            case GT -> order > 0;
            case GE -> order >= 0;
            case EQ -> order == 0;
        };
    }

    private static BigDecimal sum(Map<String, Object> row, List<OutputColumn> columns) {
        return columns.stream().map(column -> number(row, column)).filter(n -> n != null).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private static BigDecimal number(Map<String, Object> row, OutputColumn column) {
        Object value = row.get(column.alias());
        return !(value instanceof Number number) || !Double.isFinite(number.doubleValue()) ? null : new BigDecimal(value.toString());
    }

    private String text(long rows, Map<String, String> labels) {
        StringBuilder text = new StringBuilder();
        if (rows == 0) {
            say(text, labels, "EMPTY", Map.of());
            return text.toString();
        }
        say(text, labels, "ROWS", Map.of("rows", Long.toString(rows)));
        if (cycles.isEmpty()) {
            return text.toString();
        }
        OutputColumn column = reader.measure();
        String measure = heading(labels, column);
        Figures latest = cycles.lastEntry().getValue();
        BigDecimal overall = overall(latest);
        if (latest.valued > 0 && reader.cycle() != null) {
            say(text, labels, "CYCLE", Map.of("cycle", format(cycles.lastKey(), reader.cycle())));
        }
        if (reader.filtered()) {
            say(text, labels, "FILTERED", Map.of());
        } else if (overall != null) {
            say(text, labels, "OVERALL", Map.of("measure", measure, "value", format(overall, column)));
        }
        if (!reader.filtered() && alert != null && latest.valued > 0) {
            say(text, labels, "THRESHOLD", Map.of("measure", measure, "comparison", pattern(labels, alert.op().name()),
                    "limit", format(alert.value(), column), "count", Long.toString(latest.crossing), "total", Long.toString(latest.rows)));
        }
        if (latest.valued > 1) {
            extreme(text, labels, "LOWEST", latest.lowest);
            extreme(text, labels, "HIGHEST", latest.highest);
            gap(text, labels, latest.gap);
        }
        long outliers = reader.filtered() ? 0 : outliers(latest.values);
        if (outliers > 0) {
            say(text, labels, "OUTLIERS", Map.of("measure", measure, "count", Long.toString(outliers), "total", Long.toString(latest.valued)));
        }
        BigDecimal first = reader.filtered() || cycles.size() < 2 ? null : overall(cycles.firstEntry().getValue());
        if (first != null && overall != null) {
            say(text, labels, "TREND", Map.of("measure", measure,
                    "first", format(first, column), "firstCycle", format(cycles.firstKey(), reader.cycle()),
                    "last", format(overall, column), "lastCycle", format(cycles.lastKey(), reader.cycle())));
        }
        return text.toString();
    }

    private void extreme(StringBuilder text, Map<String, String> labels, String sentence, Extreme extreme) {
        if (extreme != null && !extreme.tied()) {
            label(labels, extreme.place()).ifPresent(place -> say(text, labels, sentence,
                    Map.of("place", place, "value", format(extreme.value(), reader.measure()))));
        }
    }

    private void gap(StringBuilder text, Map<String, String> labels, Extreme gap) {
        if (gap != null && !gap.tied() && gap.value().signum() > 0) {
            OutputColumn planned = reader.denominator().getFirst();
            label(labels, gap.place()).ifPresent(place -> say(text, labels, "GAP", Map.of("place", place,
                    "planned", heading(labels, planned), "done", heading(labels, reader.numerator().getFirst()),
                    "value", format(gap.value(), planned))));
        }
    }

    private BigDecimal overall(Figures figures) {
        if (figures.valued == 0) {
            return null;
        }
        if (reader.op() == MeasureOp.SUM) {
            return figures.numerator;
        }
        return figures.incomplete || figures.denominator.signum() == 0 ? null
                : figures.numerator.multiply(reader.scale()).divide(figures.denominator, MathContext.DECIMAL64);
    }

    private static String format(BigDecimal value, OutputColumn column) {
        String pattern = column.format() != null ? column.format() : switch (column.type()) {
            case PERCENT -> "0.00'%'";
            case DECIMAL -> "0.00";
            default -> "0.##";
        };
        DecimalFormat format = new DecimalFormat(pattern, DecimalFormatSymbols.getInstance(Locale.ROOT));
        format.setRoundingMode(RoundingMode.HALF_UP);
        return format.format(value);
    }

    private static String heading(Map<String, String> labels, OutputColumn column) {
        return label(labels, column.labelCode()).orElseGet(() -> RunExecutor.label(Map.of(), column.labelCode()));
    }

    private static Optional<String> label(Map<String, String> labels, String code) {
        return Optional.ofNullable(code).map(labels::get).filter(label -> !label.isBlank() && !label.equals(code))
                .map(label -> label.strip().replaceAll("[\\s\\p{Cntrl}]+", " "));
    }

    private static String pattern(Map<String, String> labels, String name) {
        return label(labels, PREFIX + name).orElseGet(() -> PATTERNS.get(PREFIX + name));
    }

    private static void say(StringBuilder text, Map<String, String> labels, String name, Map<String, String> values) {
        String sentence = PLACEHOLDER.matcher(pattern(labels, name))
                .replaceAll(found -> Matcher.quoteReplacement(values.getOrDefault(found.group(1), found.group())));
        int gap = text.isEmpty() ? 0 : 1;
        if (text.length() + gap + sentence.length() <= MAX_LENGTH) {
            text.append(" ".repeat(gap)).append(sentence);
        }
    }
}
