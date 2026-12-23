package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.ai.QuestionModel.Choice;
import org.egov.fieldwatch.ai.QuestionModel.RuleName;
import org.egov.fieldwatch.ai.QuestionModel.Severity;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.State;
import org.egov.fieldwatch.api.FlagFilter;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.stereotype.Component;

/**
 * Answers a supervisor's question about flags. The AI agent only chooses the lookup, from the masked question. The engine then runs
 * it and writes the answer, so the AI never sees a flag, a worker, an area or a count.
 */
@Component
@RequiredArgsConstructor
public class Asker {
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record FlagRow(long id, String title, String severity, String status, int level, String workerRef, String areaPath,
                          LocalDate day, BigDecimal measured, BigDecimal threshold, String innocentReason) {}

    /** name is a worker, an area, a problem or a dismissal reason. flagIds holds the newest ones. */
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record GroupRow(String name, long flags, long open, long high, List<String> problems, List<Long> flagIds) {}

    /**
     * @param sentToAi   the questions exactly as the AI read them, or null when it was not asked. Beside them it reads only the names of our rules.
     * @param hidden     words that were not sent and could not be used in the lookup
     * @param understood the lookup in plain words, so a wrong choice is easy to see
     * @param total      how many rows match, also those not listed
     */
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record Answer(String sentToAi, List<String> hidden, Show show, List<String> understood, String text, long total,
                         List<FlagRow> flags, List<GroupRow> groups) {}

    /** A ready-made question. It needs no AI. */
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record Suggestion(String id, String text) {}

    /** from and to are null when every day counts. */
    record Search(Show show, List<RuleName> rules, State state, Severity severity, boolean escalated, LocalDate from, LocalDate to, int limit,
                  List<String> workers, List<Long> flags, List<String> areas) {
        /** The part that the flag list can filter by too. */
        FlagFilter filter() {
            return new FlagFilter(Set.copyOf(flags), rules.stream().map(RuleName::rule).collect(Collectors.toSet()), state.statuses,
                    severity == Severity.ANY ? Set.of() : Set.of(severity.name().toLowerCase(Locale.ROOT)), null, escalated ? true : null, from, to, null);
        }
    }

    record Found(long total, long flagCount, List<FlagRow> flags, List<GroupRow> groups) {}

    private static final int ROWS = 10, MAX_ROWS = 50, MAX_DAYS = 365;

    private final QuestionModel model;
    private final FlagLookup lookup;

    /** Whether users may type a question of their own. The ready-made ones always work. */
    public boolean isOn() {
        return model.isOn();
    }

    public List<Suggestion> suggestions() {
        return Arrays.stream(ReadyMade.values()).map(r -> new Suggestion(r.name(), r.text)).toList();
    }

    /** Empty when there is no such suggestion. */
    public Optional<Answer> suggested(String id, Viewer viewer) {
        return Arrays.stream(ReadyMade.values()).filter(r -> r.name().equals(id)).findFirst().map(r -> run(r.choice, List.of(), QuestionMask.Masked.NOTHING, viewer));
    }

    /**
     * @param earlier the questions before this one, oldest first, so "only the high ones" can be understood. They are masked too.
     * @throws InsightModel.Unavailable when the AI does not answer
     */
    public Answer ask(String question, List<String> earlier, Viewer viewer) {
        List<RuleName> rules = lookup.rules();
        QuestionMask mask = new QuestionMask(lookup.places(viewer), rules.stream().map(RuleName::title).toList());
        QuestionMask.Masked now = mask.mask(question);
        List<QuestionMask.Masked> before = earlier.stream().map(mask::mask).toList();
        Choice choice = model.choose(now.text(), before.stream().map(QuestionMask.Masked::text).toList(), rules);
        String sent = before.isEmpty() ? now.text() : "Earlier questions:\n"
                + before.stream().map(q -> "- " + q.text() + "\n").collect(Collectors.joining()) + "Question now: " + now.text();
        // The engine remembers who or where the talk is about. The AI only says that it is the same.
        QuestionMask.Masked subject = choice.same() && !now.hasSubject() ? before.stream().reduce((a, b) -> b.hasSubject() ? b : a).orElse(now) : now;
        return run(choice, rules, new QuestionMask.Masked(sent, subject.workers(), subject.flags(), subject.areas(), now.hidden()), viewer);
    }

    private Answer run(Choice c, List<RuleName> known, QuestionMask.Masked masked, Viewer viewer) {
        // A flag number is precise, so the flag is shown whatever the AI chose.
        boolean oneFlag = !masked.flags().isEmpty();
        Show show = oneFlag ? Show.FLAGS : c.show();
        if (show == null || show == Show.NOTHING) return notUnderstood(masked);
        State state = oneFlag ? State.ANY : show == Show.DISMISSAL_REASONS ? State.DISMISSED : c.state() == null ? State.ANY : c.state();
        int days = oneFlag ? 0 : Math.min(c.days(), MAX_DAYS);
        LocalDate today = days > 0 ? lookup.newestDay(viewer).orElse(LocalDate.EPOCH) : null;
        // A rule that the AI made up is left out. Without any known one, the question was not understood.
        List<RuleName> rules = oneFlag || c.rules() == null ? List.of() : known.stream().filter(r -> c.rules().contains(r.rule())).toList();
        if (!oneFlag && c.rules() != null && !c.rules().isEmpty() && rules.isEmpty()) return notUnderstood(masked);
        Search search = new Search(show, rules, state, oneFlag || c.severity() == null ? Severity.ANY : c.severity(), !oneFlag && c.escalated(),
                days > 0 ? today.minusDays(days - 1L) : null, today, c.limit() < 1 ? ROWS : Math.min(c.limit(), MAX_ROWS), masked.workers(), masked.flags(), masked.areas());
        Found found = show == Show.FLAGS ? lookup.flags(search, viewer) : lookup.groups(search, viewer);
        return new Answer(masked.text(), masked.hidden(), show, understood(search), text(search, found), found.total(), found.flags(), found.groups());
    }

    private static Answer notUnderstood(QuestionMask.Masked masked) {
        return new Answer(masked.text(), masked.hidden(), Show.NOTHING, List.of(),
                "I can only look up flags: by worker, area, problem or status. Please ask in another way, or choose a ready-made question.", 0, List.of(), List.of());
    }

    private static List<String> understood(Search s) {
        List<String> parts = new ArrayList<>(List.of(s.state().label));
        if (s.show().by != null) parts.add(s.show().by);
        s.rules().forEach(p -> parts.add("Problem: " + p.title()));
        if (s.severity() != Severity.ANY) parts.add("Severity: " + s.severity().name().toLowerCase(Locale.ROOT));
        if (s.escalated()) parts.add("Escalated only");
        if (s.from() != null) parts.add(s.from().equals(s.to()) ? "Only " + s.to() : s.from() + " to " + s.to());
        s.workers().forEach(w -> parts.add("Worker " + w));
        s.areas().forEach(a -> parts.add("Area " + a));
        s.flags().forEach(f -> parts.add("Flag #" + f));
        return parts;
    }

    private static String text(Search s, Found found) {
        if (found.total() == 0) return "Nothing matches in your areas.";
        if (s.show() == Show.FLAGS) return count(found.total(), s.show().noun) + (found.total() == 1 ? " matches." : " match. The most urgent come first.");
        GroupRow first = found.groups().get(0);
        String what = s.show().noun;
        if (found.total() == 1) return "1 " + what + ", with " + count(found.flagCount(), "matching flag") + ".";
        return count(found.total(), what) + ", with " + count(found.flagCount(), "matching flag") + ". The first in the list has " + first.flags() + ".";
    }

    private static String count(long n, String what) {
        return n + " " + what + (n == 1 ? "" : "s");
    }
}
