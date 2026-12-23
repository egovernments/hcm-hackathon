package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** Lets an insight through only when it stays with the facts it was given and is worded fairly. */
@Component
class InsightChecker {
    private static final Logger log = LoggerFactory.getLogger(InsightChecker.class);
    static final int MIN_FLAGS_FOR_SUPPORT = 3;
    private static final int MAX_TEXT = 700;
    private static final Pattern LABEL = Pattern.compile("\\b[FWAS]\\d+\\b");
    private static final Pattern NUMBER = Pattern.compile("(?<![\\w-])\\d+(?:\\.\\d+)?");
    private static final Pattern UNFAIR = Pattern.compile("\\b(fraud\\w*|cheat\\w*|fak(e|ed|ing)|l(ie|ied|ying|iar)|steal\\w*|stole\\w*|theft"
            + "|lazy|guilty|dishonest\\w*|negligen\\w*|incompeten\\w*|punish\\w*|penal\\w*|suspend\\w*|dismiss (him|her|them)|misconduct)\\b",
            Pattern.CASE_INSENSITIVE);

    /** An insight with real ids in place of labels. */
    record Checked(Reply.Item item, List<Long> flagIds, String areaPath, String aboutUser, int minLevel) {
        String fingerprint() {
            return item.type() + "|" + flagIds.stream().map(String::valueOf).collect(Collectors.joining(","));
        }
    }

    private final ObjectMapper mapper;

    InsightChecker(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    List<Checked> check(Reply reply, Facts facts) {
        List<Checked> kept = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (Reply.Item item : reply.insights()) {
            String problem = problem(item, facts);
            if (problem != null) {
                log.warn("An insight of type {} was dropped: {}", item.type(), problem);
                continue;
            }
            Checked checked = resolve(item, facts);
            if (seen.add(checked.fingerprint())) kept.add(checked);
        }
        return kept;
    }

    /** Null when the insight is fine. The text itself is never logged. */
    String problem(Reply.Item item, Facts facts) {
        List<String> texts = Arrays.asList(item.title(), item.summary(), item.likelyCause(), item.suggestedAction(), item.coaching());
        if (item.type() == null || item.confidence() == null || item.flags() == null || texts.stream().anyMatch(t -> t == null || t.isBlank())) {
            return "a field is empty";
        }
        if (texts.stream().anyMatch(t -> t.length() > MAX_TEXT)) return "a text is too long";
        if (item.flags().isEmpty() || !facts.keys().flagIds().keySet().containsAll(item.flags())) return "it names no flags, or unknown ones";
        String all = String.join("\n", texts);
        if (LABEL.matcher(all).find()) return "a label is in the text";
        if (isUnfair(all)) return "the wording is not fair";
        List<Facts.FlagFact> flags = flagsOf(item, facts);
        if (!allowedNumbers(flags, facts).containsAll(numbers(all))) return "a number is not in the data";
        return item.type() == Reply.Type.SUPPORT_NEEDED ? supportProblem(item, flags) : null;
    }

    private static String supportProblem(Reply.Item item, List<Facts.FlagFact> flags) {
        String supervisor = item.supervisor().orElse(null);
        if (supervisor == null || flags.stream().anyMatch(f -> !supervisor.equals(f.supervisor()))) return "a flag is not the supervisor's own";
        return flags.size() < MIN_FLAGS_FOR_SUPPORT ? "too few flags to speak about a supervisor" : null;
    }

    private static List<Facts.FlagFact> flagsOf(Reply.Item item, Facts facts) {
        Set<String> refs = new HashSet<>(item.flags());
        return facts.flags().stream().filter(f -> refs.contains(f.ref())).toList();
    }

    private static Checked resolve(Reply.Item item, Facts facts) {
        List<Facts.FlagFact> flags = flagsOf(item, facts);
        List<Long> ids = flags.stream().map(f -> facts.keys().flagIds().get(f.ref())).sorted().toList();
        String area = flags.stream().map(f -> facts.keys().areas().get(f.area())).reduce(InsightChecker::common).orElseThrow();
        boolean support = item.type() == Reply.Type.SUPPORT_NEEDED;
        // A supervisor is named only in a support insight, which only the levels above see.
        return new Checked(item, ids, area, support ? facts.keys().supervisors().get(item.supervisor().orElseThrow()) : null, support ? 2 : 1);
    }

    /** The smallest area that holds both: "d1/b1/a1/" and "d1/b1/a2/" give "d1/b1/". */
    static String common(String a, String b) {
        String shared = a;
        while (!b.startsWith(shared)) shared = FactCollector.parent(shared);
        return shared;
    }

    /** Numbers of the insight's own flags, their rules, areas and supervisor, and plain counts of those flags. */
    private Set<BigDecimal> allowedNumbers(List<Facts.FlagFact> flags, Facts facts) {
        Set<BigDecimal> allowed = new TreeSet<>(); // a TreeSet compares by value, so 20 equals 20.0
        List<Function<Facts.FlagFact, Object>> parts = List.of(Facts.FlagFact::ref, Facts.FlagFact::rule, Facts.FlagFact::worker,
                Facts.FlagFact::area, Facts.FlagFact::supervisor, Facts.FlagFact::daysAgo, Facts.FlagFact::hour, Facts.FlagFact::status,
                Facts.FlagFact::severity, Facts.FlagFact::dismissalReason, Facts.FlagFact::contactMade, Facts.FlagFact::actionType,
                Facts.FlagFact::reviewStartedLate, Facts.FlagFact::finishedLate);
        for (Function<Facts.FlagFact, Object> part : parts) {
            List<Object> values = flags.stream().map(part).filter(Objects::nonNull).toList();
            allowed.add(BigDecimal.valueOf(values.stream().distinct().count()));
            values.stream().collect(Collectors.groupingBy(v -> v, Collectors.counting())).values()
                    .forEach(n -> allowed.add(BigDecimal.valueOf(n)));
        }
        flags.forEach(f -> addNumbers(mapper.valueToTree(f), allowed));
        facts.rules().stream().filter(r -> flags.stream().anyMatch(f -> f.rule().equals(r.rule()))).forEach(r -> addNumbers(mapper.valueToTree(r), allowed));
        facts.areas().stream().filter(a -> flags.stream().anyMatch(f -> f.area().equals(a.area()))).forEach(a -> addNumbers(mapper.valueToTree(a), allowed));
        facts.supervisors().stream().filter(s -> flags.stream().anyMatch(f -> s.supervisor().equals(f.supervisor())))
                .forEach(s -> addNumbers(mapper.valueToTree(s), allowed));
        return allowed;
    }

    private static void addNumbers(JsonNode node, Set<BigDecimal> into) {
        if (node.isNumber()) {
            into.add(node.decimalValue());
        } else if (node.isTextual()) {
            into.addAll(numbers(node.asText()));
        } else {
            node.forEach(child -> addNumbers(child, into));
        }
    }

    static boolean isUnfair(String text) {
        return UNFAIR.matcher(text).find();
    }

    static Set<BigDecimal> numbers(String text) {
        Set<BigDecimal> found = new TreeSet<>();
        for (Matcher m = NUMBER.matcher(text.replaceAll("(?<=\\d),(?=\\d{3})", "")); m.find(); ) found.add(new BigDecimal(m.group()));
        return found;
    }
}
