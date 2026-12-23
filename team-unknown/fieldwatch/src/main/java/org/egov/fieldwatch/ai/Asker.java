package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.ai.AskedDays.Period;
import org.egov.fieldwatch.ai.QuestionModel.Choice;
import org.egov.fieldwatch.ai.QuestionModel.RuleName;
import org.egov.fieldwatch.ai.QuestionModel.Severity;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.Sort;
import org.egov.fieldwatch.ai.QuestionModel.State;
import org.egov.fieldwatch.api.FlagFilter;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.config.Limits;
import org.springframework.stereotype.Component;

/**
 * Answers a supervisor's question about flags. The AI agent only chooses the lookup, from the masked question. The engine then runs
 * it and writes the answer, so the AI never sees a flag, a worker, an area or a count.
 */
@Component
@RequiredArgsConstructor
public class Asker {
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record FlagRow(long id, String title, String severity, String status, int level, String workerRef, String workerName, String areaPath,
                          LocalDate day, BigDecimal measured, BigDecimal threshold, String innocentReason) {
        /** What to call the worker, or null for a flag about an area. */
        String worker() {
            return workerName != null ? workerName : workerRef;
        }
    }

    /** name is a worker, an area, a supervisor, a problem, a day, a status, a severity or a dismissal reason. flagIds holds the newest ones. */
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record GroupRow(String name, long flags, long open, long high, long overdue, List<String> problems, List<Long> flagIds) {}

    /**
     * @param sentToAi   the questions exactly as the AI read them, or null when it was not asked. Beside them it reads only the names of our rules.
     * @param hidden     words that were not sent and could not be used in the lookup
     * @param understood the lookup in plain words, so a wrong choice is easy to see
     * @param total      how many rows match, also those not listed
     * @param first      how many rows to show at first. The others wait for a click
     * @param next       questions that look closer at this answer. They need no AI
     */
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record Answer(String sentToAi, List<String> hidden, Show show, List<String> understood, String text, long total, int first,
                         List<FlagRow> flags, List<GroupRow> groups, List<Suggestion> next) {}

    /** A ready-made question. It needs no AI. */
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record Suggestion(String id, String text) {}

    record Search(Show show, List<RuleName> rules, State state, Severity severity, boolean escalated, boolean overdue, Period period, int limit, Sort sort,
                  List<String> workers, List<Long> flags, List<String> areas) {
        /** The part that the flag list can filter by too. */
        FlagFilter filter() {
            return new FlagFilter(Set.copyOf(flags), rules.stream().map(RuleName::rule).collect(Collectors.toSet()), state.statuses,
                    severity == Severity.ANY ? Set.of() : Set.of(severity.name().toLowerCase(Locale.ROOT)), null, escalated ? true : null, period.from(), period.to(), null);
        }
    }

    record Found(long total, long flagCount, List<FlagRow> flags, List<GroupRow> groups) {}

    /** A few rows of these would hide what the question is about, such as whether it gets better. */
    private static final Set<Show> WHOLE = Set.of(Show.DAYS, Show.STATUSES, Show.SEVERITIES);
    private static final String DOWNWARD = "You can ask about this campaign in your own areas, and about the areas, workers and supervisors below you. "
            + "Supervisors at your level or above, other areas and other campaigns are not shown.";

    private final QuestionModel model;
    private final FlagLookup lookup;

    /** Whether users may type a question of their own. The ready-made ones always work. */
    public boolean isOn() {
        return model.isOn();
    }

    /** The questions that fit what is in the user's areas now. */
    public List<Suggestion> suggestions(Viewer viewer) {
        return ReadyMade.offer(lookup.now(viewer), viewer.hasSupervisorsBelow(), lookup.rules());
    }

    /** Empty when there is no such suggestion. */
    public Optional<Answer> suggested(String id, Viewer viewer) {
        return ReadyMade.find(id).map(asked -> run(asked.choice(), lookup.rules(), asked.subject(), viewer));
    }

    /**
     * @param earlier the questions before this one, oldest first, so "only the high ones" can be understood. They are masked too.
     * @throws InsightModel.Unavailable when the AI does not answer
     */
    public Answer ask(String question, List<String> earlier, Viewer viewer) {
        List<RuleName> rules = lookup.rules();
        QuestionMask mask = new QuestionMask(lookup.places(viewer), lookup.workerNames(viewer), rules.stream().map(RuleName::title).toList());
        QuestionMask.Masked now = mask.mask(question);
        if (!now.hasSubject() && !now.unknownCodes().isEmpty()) {
            return said(new QuestionMask.Masked(null, List.of(), List.of(), List.of(), List.of(), List.of()), Show.OUTSIDE,
                    String.join(", ", now.unknownCodes()) + " is not in your areas. " + DOWNWARD);
        }
        List<QuestionMask.Masked> before = earlier.stream().map(mask::mask).toList();
        Choice chosen = model.choose(now.text(), before.stream().map(QuestionMask.Masked::text).toList(), rules);
        Choice choice = AskedDays.back(now.text()).map(chosen::during).orElse(chosen);
        String sent = before.isEmpty() ? now.text() : "Earlier questions:\n"
                + before.stream().map(q -> "- " + q.text() + "\n").collect(Collectors.joining()) + "Question now: " + now.text();
        // The engine remembers who or where the talk is about. The AI only says that it is the same.
        QuestionMask.Masked subject = choice.same() && !now.hasSubject() ? before.stream().reduce((a, b) -> b.hasSubject() ? b : a).orElse(now) : now;
        return run(choice, rules, new QuestionMask.Masked(sent, subject.workers(), subject.flags(), subject.areas(), now.hidden(), now.days()), viewer);
    }

    private Answer run(Choice c, List<RuleName> known, QuestionMask.Masked masked, Viewer viewer) {
        // A flag number is precise, so the flag is shown whatever the AI chose.
        boolean oneFlag = !masked.flags().isEmpty();
        Show show = oneFlag ? Show.FLAGS : c.show();
        if (show == null || show == Show.NOTHING) return notUnderstood(masked);
        if (show == Show.OUTSIDE || show == Show.SUPERVISORS && !viewer.hasSupervisorsBelow()) return said(masked, Show.OUTSIDE, DOWNWARD);
        State state = oneFlag ? State.ANY : show == Show.DISMISSAL_REASONS ? State.DISMISSED : c.state() == null ? State.ANY : c.state();
        // A rule that the AI made up is left out. Without any known one, the question was not understood.
        List<RuleName> rules = oneFlag || c.rules() == null ? List.of() : known.stream().filter(r -> c.rules().contains(r.rule())).toList();
        if (!oneFlag && c.rules() != null && !c.rules().isEmpty() && rules.isEmpty()) return notUnderstood(masked);
        if (rules.size() > 1 && rules.size() == known.size()) rules = List.of(); // every rule is no choice
        Limits.Ai limits = Limits.current().ai();
        // When one is asked for, one is shown and the rest is behind "Show more".
        int rows = c.limit() <= 1 ? limits.askRows() : Math.min(c.limit(), limits.askMaxRows());
        Search search = new Search(show, rules, state, oneFlag || c.severity() == null ? Severity.ANY : c.severity(), !oneFlag && c.escalated(),
                !oneFlag && c.overdue(), oneFlag ? Period.ALWAYS : period(c, masked, viewer), rows,
                sort(c, show), masked.workers(), masked.flags(), masked.areas());
        Found found = show == Show.FLAGS ? lookup.flags(search, viewer) : lookup.groups(search, viewer);
        // A flag that is named is shown, also when only a number was asked for.
        if (c.countOnly() && !oneFlag) {
            return new Answer(masked.text(), masked.hidden(), show, understood(search), number(search, found), found.total(), 0, List.of(), List.of(), List.of());
        }
        return new Answer(masked.text(), masked.hidden(), show, understood(search), text(search, found), found.total(), firstRows(c, search), found.flags(), found.groups(),
                ReadyMade.next(show, !masked.workers().isEmpty(), viewer.hasSupervisorsBelow(), found, known));
    }

    /** LARGEST is only for flags and FEWEST only for the rest. Elsewhere they change nothing, so they are not named in the answer. */
    private static Sort sort(Choice c, Show show) {
        return c.sort() == null || c.sort() == (show == Show.FLAGS ? Sort.FEWEST : Sort.LARGEST) ? Sort.USUAL : c.sort();
    }

    private static int firstRows(Choice c, Search search) {
        if (c.limit() == 1 && !WHOLE.contains(search.show())) return 1;
        return c.limit() > 0 || WHOLE.contains(search.show()) ? search.limit() : Limits.current().ai().askFirstRows();
    }

    /** Today is the newest day with flags. */
    private Period period(Choice c, QuestionMask.Masked masked, Viewer viewer) {
        if (masked.days().isEmpty() && c.days() < 1 && c.daysAgo() < 1) return Period.ALWAYS;
        LocalDate today = lookup.newestDay(viewer).orElse(LocalDate.EPOCH);
        if (!masked.days().isEmpty()) return AskedDays.period(masked.days(), today);
        LocalDate last = today.minusDays(Math.max(0, Math.min(c.daysAgo(), Limits.current().ai().askMaxDays())));
        return new Period(last.minusDays(Math.max(1, Math.min(c.days(), Limits.current().ai().askMaxDays())) - 1L), last);
    }

    private static Answer notUnderstood(QuestionMask.Masked masked) {
        return said(masked, Show.NOTHING, "I only have information about this campaign's flags. I don't have any other context. "
                + "You can ask about flags by worker, area, supervisor, problem, day or status.");
    }

    private static Answer said(QuestionMask.Masked masked, Show show, String text) {
        return new Answer(masked.text(), masked.hidden(), show, List.of(), text, 0, 0, List.of(), List.of(), List.of());
    }

    private static List<String> understood(Search s) {
        List<String> parts = new ArrayList<>(List.of(s.state().label));
        if (s.show().by != null) parts.add(s.show().by);
        s.rules().forEach(p -> parts.add("Problem: " + p.title()));
        if (s.severity() != Severity.ANY) parts.add("Severity: " + s.severity().name().toLowerCase(Locale.ROOT));
        if (s.escalated()) parts.add("Escalated only");
        if (s.overdue()) parts.add("Overdue only");
        LocalDate from = s.period().from(), to = s.period().to();
        if (from != null) parts.add(from.equals(to) ? "Only " + to : from.equals(LocalDate.EPOCH) ? "Until " + to : from + " to " + to);
        if (s.sort() != Sort.USUAL) parts.add(s.sort().label);
        s.workers().forEach(w -> parts.add("Worker " + w));
        s.areas().forEach(a -> parts.add("Area " + a));
        s.flags().forEach(f -> parts.add("Flag #" + f));
        return parts;
    }

    private static String text(Search s, Found found) {
        if (found.total() == 0) return "Nothing matches in your areas.";
        if (s.show() == Show.FLAGS) {
            return count(found.total(), s.show().noun) + (found.total() == 1 ? " matches." : " match." + (s.sort() == Sort.USUAL ? " The most urgent come first." : ""));
        }
        GroupRow first = found.groups().get(0);
        String what = s.show().noun;
        if (s.show() == Show.SUPERVISORS) return count(found.total(), what) + " below you. The first in the list has "
                + count(first.open(), "open flag") + ", " + first.overdue() + " overdue.";
        if (found.total() == 1) return "1 " + what + ", with " + count(found.flagCount(), "matching flag") + ".";
        return count(found.total(), what) + ", with " + count(found.flagCount(), "matching flag") + ". The first in the list has " + first.flags() + ".";
    }

    /** One sentence, without a word about rows that are not shown. */
    private static String number(Search s, Found found) {
        if (found.total() == 0) return "None in your areas.";
        String rows = count(found.total(), s.show().noun);
        return s.show() == Show.FLAGS ? rows + "." : rows + ", with " + count(found.flagCount(), "matching flag") + ".";
    }

    private static String count(long n, String what) {
        String many = what.endsWith("ity") ? what.replaceFirst("y$", "ies") : what + (what.endsWith("s") ? "es" : "s");
        return n + " " + (n == 1 ? what : many);
    }
}
