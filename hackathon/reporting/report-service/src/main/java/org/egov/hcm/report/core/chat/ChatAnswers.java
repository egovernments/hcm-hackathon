package org.egov.hcm.report.core.chat;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.egov.hcm.report.core.config.Messages;
import org.egov.hcm.report.core.config.TemplateCatalog.ColumnType;
import org.egov.hcm.report.core.config.TemplateCatalog.Layout;
import org.egov.hcm.report.core.config.TemplateCatalog.Measure;
import org.egov.hcm.report.core.config.TemplateCatalog.MeasureOp;
import org.egov.hcm.report.core.config.TemplateCatalog.Operand;
import org.egov.hcm.report.core.insight.FigureReader;
import org.egov.hcm.report.core.insight.FigureReader.Row;
import org.egov.hcm.report.core.query.QueryBuilder;
import org.egov.hcm.report.core.spec.ResolvedSheet;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecColumn;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.port.LocalizationPort;
import org.springframework.stereotype.Component;

@Component
public class ChatAnswers {

    /** The sentence, the number of areas it is about, their level, and what a next question could be about. */
    public record Answer(String text, long areas, int level, String measure, String area, String place, Long earlierCycle) {
    }

    private static final String CYCLE = "cycle";
    private static final String SENTENCE = "HCM_CHAT_ANSWER_";
    private static final Set<ColumnType> NUMERIC = Set.of(ColumnType.INTEGER, ColumnType.DECIMAL, ColumnType.PERCENT);

    private final FigureReader figures;
    private final QueryBuilder builder;
    private final LocalizationPort labels;

    public ChatAnswers(FigureReader figures, QueryBuilder builder, LocalizationPort labels) {
        this.figures = figures;
        this.builder = builder;
        this.labels = labels;
    }

    public Answer answer(ResolvedSpec spec, String columnKey, String ask, String locale) {
        ResolvedSheet sheet = spec.sheets().stream().filter(s -> s.layout() == Layout.AGGREGATE && s.splitBy() == null)
                .filter(s -> s.groupBy().contains(SpecResolver.BOUNDARY) && Set.of(SpecResolver.BOUNDARY, CYCLE).containsAll(s.groupBy()))
                .filter(s -> s.column(columnKey).filter(c -> NUMERIC.contains(c.definition().type()) && c.repeatPer() == null
                        && !c.personal() && !columnKey.equals(CYCLE)).isPresent()).findFirst()
                .orElseThrow(() -> unsuitable("No sheet of this report has this number once per area. Propose a report instead."));
        SpecColumn column = sheet.column(columnKey).orElseThrow();
        List<Row> rows = new ArrayList<>();
        figures.each(spec, sheet, row -> {
            if (row.number(columnKey) != null) {
                rows.add(row);
            }
        });
        if (rows.isEmpty()) {
            return new Answer(Messages.text(locale, SENTENCE + "NONE", Map.of()), 0, sheet.boundaryLevel(), null, null, null, null);
        }
        BigDecimal cycle = !sheet.groupBy().contains(CYCLE) ? null
                : rows.stream().map(r -> r.number(CYCLE)).filter(c -> c != null).max(BigDecimal::compareTo).orElse(null);
        List<Row> latest = cycle == null ? rows : rows.stream().filter(r -> r.number(CYCLE) != null && r.number(CYCLE).compareTo(cycle) == 0).toList();
        String inCycle = cycle == null ? "" : "_CYCLE";
        String cycleNumber = cycle == null ? "" : cycle.stripTrailingZeros().toPlainString();
        String measure = name(spec, locale, column.definition().labelCode(), columnKey.replace("_pct", " percentage").replace('_', ' '));
        Long earlier = cycle == null ? null : rows.stream().map(r -> r.number(CYCLE)).filter(c -> c != null && c.compareTo(cycle) < 0)
                .max(BigDecimal::compareTo).map(BigDecimal::longValue).orElse(null);
        long areas = latest.stream().map(Row::path).distinct().count();
        if (ask.equals("OVERALL")) {
            return new Answer(Messages.text(locale, SENTENCE + "OVERALL" + inCycle,
                    Map.of("measure", measure, "cycle", cycleNumber, "value", format(overall(spec, column, latest), column))), areas, sheet.boundaryLevel(), measure,
                    null, null, earlier);
        }
        int direction = ask.equals("LOWEST") ? 1 : -1;
        BigDecimal best = latest.stream().map(r -> r.number(columnKey)).min((a, b) -> direction * a.compareTo(b)).orElseThrow();
        List<String> places = latest.stream().filter(r -> r.number(columnKey).compareTo(best) == 0)
                .map(r -> r.path().stream().filter(p -> !p.isBlank()).reduce((a, b) -> b).orElse("")).distinct().toList();
        String place = name(spec, locale, places.getFirst(), places.getFirst());
        String answer = Messages.text(locale, SENTENCE + (ask.equals("LOWEST") ? "LOWEST" : "HIGHEST") + inCycle,
                Map.of("measure", measure, "cycle", cycleNumber, "place", place, "value", format(best, column)));
        return new Answer(places.size() == 1 ? answer
                : answer + " " + Messages.text(locale, SENTENCE + "TIED", Map.of("count", Integer.toString(places.size() - 1))), areas, sheet.boundaryLevel(),
                measure, places.getFirst(), place, earlier);
    }

    private BigDecimal overall(ResolvedSpec spec, SpecColumn column, List<Row> rows) {
        Measure measure = column.measure();
        List<String> keys = measure == null ? List.of(column.key()) : measure.of().stream().map(Operand::keys).flatMap(List::stream).toList();
        if (keys.stream().anyMatch(builder.notAdditive(spec.dataset())::contains)
                || measure == null && column.definition().type() == ColumnType.PERCENT
                || measure != null && measure.op() == MeasureOp.CHANGE) {
            throw unsuitable("This number cannot be added up across areas. Propose a report instead.");
        }
        if (measure == null || measure.op() != MeasureOp.RATIO) {
            return sum(rows, List.of(column.key()));
        }
        BigDecimal under = sum(rows, measure.of().getLast().keys());
        if (measure.of().stream().anyMatch(of -> of.keys().isEmpty() || rows.stream().anyMatch(r -> !r.values().keySet().containsAll(of.keys())))
                || under.signum() == 0) {
            throw unsuitable("The overall value cannot be worked out from this report. Propose a report instead.");
        }
        BigDecimal scale = measure.scale() == null ? BigDecimal.ONE : measure.scale();
        return sum(rows, measure.of().getFirst().keys()).multiply(scale).divide(under, MathContext.DECIMAL64);
    }

    private static BigDecimal sum(List<Row> rows, List<String> keys) {
        return rows.stream().flatMap(r -> keys.stream().map(r::number)).filter(n -> n != null).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private String name(ResolvedSpec spec, String locale, String code, String otherwise) {
        String label = labels.labels(spec.scope().tenantId(), locale, List.of(code)).get(code);
        return label == null || label.isBlank() || label.equals(code) ? otherwise : Grounding.plain(label, 200);
    }

    private static String format(BigDecimal value, SpecColumn column) {
        BigDecimal rounded = value.setScale(column.definition().type() == ColumnType.INTEGER ? 0 : 1, RoundingMode.HALF_UP);
        return rounded.toPlainString() + (column.definition().type() == ColumnType.PERCENT ? "%" : "");
    }

    private static ReportException unsuitable(String reason) {
        return ReportException.invalidSpec(reason, Map.of("field", "column"));
    }
}
