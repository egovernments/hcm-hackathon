package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import lombok.RequiredArgsConstructor;
import org.egov.fieldwatch.ai.AskedDays.Period;
import org.egov.fieldwatch.ai.QuestionModel.Choice;
import org.egov.fieldwatch.ai.QuestionModel.FigureName;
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
     * @param heading    what the numbers of the groups are, such as Refused, or null for flags
     * @param understood the lookup in plain words, so a wrong choice is easy to see
     * @param total      how many rows match, also those not listed
     * @param first      how many rows to show at first, 0 when the text says it all. The others wait for a click
     * @param next       questions that look closer at this answer. They need no AI
     */
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record Answer(String sentToAi, List<String> hidden, Show show, String heading, List<String> understood, String text, long total, int first,
                         List<FlagRow> flags, List<GroupRow> groups, List<Suggestion> next) {}

    /** A ready-made question. It needs no AI. */
    @JsonNaming(PropertyNamingStrategies.LowerCamelCaseStrategy.class)
    public record Suggestion(String id, String text) {}

    record Search(Show show, List<RuleName> rules, State state, Severity severity, boolean escalated, boolean overdue, Period period, int limit, Sort sort,
                  List<String> workers, List<Long> flags, List<String> areas) {
        /** The part that the flag list can filter by too. */
        FlagFilter filter() {
            return new FlagFilter(Set.copyOf(flags), rules.stream().map(RuleName::rule).collect(Collectors.toSet()), state.statuses,
                    severity == Severity.ANY ? Set.of() : Set.of(severity.name().toLowerCase(Locale.ROOT)), null, escalated ? true : null, period.from(), period.to(), null,
                    Set.of());
        }
    }

    record Found(long total, List<FlagRow> flags, List<GroupRow> groups) {}

    /** A few rows of these would hide what the question is about, such as whether it gets better. */
    private static final Set<Show> WHOLE = Set.of(Show.DAYS, Show.STATUSES, Show.SEVERITIES);
    /** What a sentence can call by its name. */
    private static final Set<Show> NAMED = Set.of(Show.WORKERS, Show.AREAS, Show.SUBAREAS, Show.PROBLEMS);
    private static final Map<Sort, String> FIRST = Map.of(Sort.USUAL, "most urgent", Sort.NEWEST, "newest", Sort.OLDEST, "oldest",
            Sort.LARGEST, "farthest from its limit", Sort.FEWEST, "most urgent");
    /** "Which workers have the most?" asks for more than one, although a small model often reads it as one. */
    private static final Pattern MORE_THAN_ONE = Pattern.compile("(?i)\\b(which|what) (workers|areas|teams|supervisors|problems|days|flags)\\b");
    /** Asks for a number, although a small model often wants to list. */
    private static final Pattern HOW_MANY = Pattern.compile("(?i)^\\W*((and|so|but) )?(how many|number of)\\b(?!.*\\b(each|every|per|by)\\b).*");
    private static final Set<Show> COUNTED = Set.of(Show.FLAGS, Show.WORKERS, Show.AREAS, Show.SUBAREAS, Show.TOTAL);
    private static final String DOWNWARD = "You can ask about this campaign in your own areas, and about the areas, workers and supervisors below you. "
            + "Supervisors at your level or above, other areas and other campaigns are not shown.";

    private final QuestionModel model;
    private final FlagLookup lookup;
    private final CampaignFigures figures;
    private final FigureCounts counts;
    private final Figures known;

    /** Whether users may type a question of their own. The ready-made ones always work. */
    public boolean isOn() {
        return model.isOn();
    }

    /** The questions that fit what is in the user's areas now. */
    public List<Suggestion> suggestions(Viewer viewer) {
        return ReadyMade.offer(lookup.now(viewer), figures.has(Figures.VISITS, viewer), viewer.hasSupervisorsBelow(), lookup.rules());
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
        List<String> places = Stream.concat(lookup.places(viewer).stream(), counts.places(viewer).stream()).distinct().toList();
        List<String> titles = Stream.concat(rules.stream().map(RuleName::title), known.names().stream().map(FigureName::title)).toList();
        QuestionMask mask = new QuestionMask(places, lookup.workerNames(viewer), titles);
        QuestionMask.Masked now = mask.mask(question);
        if (!now.hasSubject() && !now.unknownCodes().isEmpty()) {
            return said(new QuestionMask.Masked(null, List.of(), List.of(), List.of(), List.of(), List.of()), Show.OUTSIDE,
                    String.join(", ", now.unknownCodes()) + " is not in your areas. " + DOWNWARD);
        }
        List<QuestionMask.Masked> before = earlier.stream().map(mask::mask).toList();
        Choice chosen = model.choose(now.text(), before.stream().map(QuestionMask.Masked::text).toList(), rules, known.names());
        Choice choice = corrected(chosen, now.text());
        String sent = before.isEmpty() ? now.text() : "Earlier questions:\n"
                + before.stream().map(q -> "- " + q.text() + "\n").collect(Collectors.joining()) + "Question now: " + now.text();
        // The engine remembers who or where the talk is about. The AI only says that it is the same.
        QuestionMask.Masked subject = choice.same() && !now.hasSubject() ? before.stream().reduce((a, b) -> b.hasSubject() ? b : a).orElse(now) : now;
        QuestionMask.Masked asked = new QuestionMask.Masked(sent, subject.workers(), subject.flags(), subject.areas(), now.hidden(), now.days());
        if (choice.isAboutFlags() || isRefused(choice)) return run(choice, rules, asked, viewer);
        return known.fitting(choice.figure(), now.text()).map(f -> run(choice.about(f.code()), rules, asked, viewer)).orElseGet(() -> CampaignFigures.notCounted(asked));
    }

    /** What the words of the question settle, whatever the AI chose. Only the question now is read here, never the ones before it. */
    private Choice corrected(Choice chosen, String question) {
        Choice c = AskedDays.back(question).map(chosen::during).orElse(chosen);
        if (c.limit() == 1 && MORE_THAN_ONE.matcher(question).find()) c = c.withoutLimit();
        if (c.isAboutFlags() && c.show() != Show.OUTSIDE) c = known.missed(c, question).orElse(c);
        return HOW_MANY.matcher(question).matches() && COUNTED.contains(c.show()) ? c.asCount() : c;
    }

    private Answer run(Choice c, List<RuleName> known, QuestionMask.Masked masked, Viewer viewer) {
        return c.isAboutFlags() || isRefused(c) || !masked.flags().isEmpty() ? flags(c, known, masked, viewer) : figures.answer(c, masked, viewer);
    }

    private static boolean isRefused(Choice c) {
        return c.show() == null || c.show() == Show.NOTHING || c.show() == Show.OUTSIDE;
    }

    private Answer flags(Choice c, List<RuleName> known, QuestionMask.Masked masked, Viewer viewer) {
        // A flag number is precise, so the flag is shown whatever the AI chose.
        boolean oneFlag = !masked.flags().isEmpty();
        Show show = oneFlag || c.show() == Show.TOTAL ? Show.FLAGS : c.show();
        if (show == null || show == Show.NOTHING) return notUnderstood(masked);
        if (show == Show.OUTSIDE || show == Show.SUPERVISORS && !viewer.hasSupervisorsBelow()) return said(masked, Show.OUTSIDE, DOWNWARD);
        State state = oneFlag ? State.ANY : show == Show.DISMISSAL_REASONS ? State.DISMISSED : c.state() == null ? State.ANY : c.state();
        // A rule that the AI made up is left out. Without any known one, the question was not understood.
        List<RuleName> rules = oneFlag || c.rules() == null ? List.of() : known.stream().filter(r -> c.rules().contains(r.rule())).toList();
        if (!oneFlag && c.rules() != null && !c.rules().isEmpty() && rules.isEmpty()) return notUnderstood(masked);
        if (rules.size() > 1 && rules.size() == known.size()) rules = List.of(); // every rule is no choice
        Limits.Ai limits = Limits.current().ai();
        int asked = c.limit();
        // When one is asked for, the others can still be opened.
        int rows = asked <= 1 ? limits.askRows() : Math.min(asked, limits.askMaxRows());
        Search search = new Search(show, rules, state, oneFlag || c.severity() == null ? Severity.ANY : c.severity(), !oneFlag && c.escalated(),
                !oneFlag && c.overdue(), oneFlag ? Period.ALWAYS : period(c, masked, lookup.newestDay(viewer).orElse(LocalDate.EPOCH)), rows,
                sort(c, show), masked.workers(), masked.flags(), masked.areas());
        Found found = show == Show.FLAGS ? lookup.flags(search, viewer) : lookup.groups(search, viewer);
        // A flag that is named is shown, also when only a number was asked for.
        if (c.countOnly() && !oneFlag) {
            return new Answer(masked.text(), masked.hidden(), show, null, understood(search), number(search, found), found.total(), 0, List.of(), List.of(), List.of());
        }
        return new Answer(masked.text(), masked.hidden(), show, null, understood(search), text(search, found, asked), found.total(),
                firstRows(asked, search, found), found.flags(), found.groups(),
                ReadyMade.next(show, !masked.workers().isEmpty(), viewer.hasSupervisorsBelow(), found, known));
    }

    /** LARGEST is only for flags and FEWEST only for the rest. Elsewhere they change nothing, so they are not named in the answer. */
    private static Sort sort(Choice c, Show show) {
        return c.sort() == null || c.sort() == (show == Show.FLAGS ? Sort.FEWEST : Sort.LARGEST) ? Sort.USUAL : c.sort();
    }

    private static int firstRows(int asked, Search search, Found found) {
        if (isOneName(search, found, asked)) return 0; // the sentence says it all
        if (asked == 1 && search.show() == Show.FLAGS) return 1;
        return asked > 1 || WHOLE.contains(search.show()) ? search.limit() : Limits.current().ai().askFirstRows();
    }

    /** @param today the newest day with flags, or with numbers. In a replay the clock can stand later */
    static Period period(Choice c, QuestionMask.Masked masked, LocalDate today) {
        if (masked.days().isEmpty() && c.days() < 1 && c.daysAgo() < 1) return Period.ALWAYS;
        if (!masked.days().isEmpty()) return AskedDays.period(masked.days(), today);
        LocalDate last = today.minusDays(Math.max(0, Math.min(c.daysAgo(), Limits.current().ai().askMaxDays())));
        return new Period(last.minusDays(Math.max(1, Math.min(c.days(), Limits.current().ai().askMaxDays())) - 1L), last);
    }

    private static Answer notUnderstood(QuestionMask.Masked masked) {
        return said(masked, Show.NOTHING, "I only have information about this campaign: its flags and its numbers, such as"
                + " how many visits were recorded. I don't have any other context.");
    }

    private static Answer said(QuestionMask.Masked masked, Show show, String text) {
        return new Answer(masked.text(), masked.hidden(), show, null, List.of(), text, 0, 0, List.of(), List.of(), List.of());
    }

    private static List<String> understood(Search s) {
        List<String> parts = new ArrayList<>(List.of(s.state().label));
        if (s.show().by != null) parts.add(s.show().by);
        s.rules().forEach(p -> parts.add("Problem: " + p.title()));
        if (s.severity() != Severity.ANY) parts.add("Severity: " + s.severity().name().toLowerCase(Locale.ROOT));
        if (s.escalated()) parts.add("Reported only");
        if (s.overdue()) parts.add("Overdue only");
        LocalDate from = s.period().from(), to = s.period().to();
        if (from != null) parts.add(from.equals(to) ? "Only " + to : from.equals(LocalDate.EPOCH) ? "Until " + to : from + " to " + to);
        if (s.sort() != Sort.USUAL) parts.add(s.sort().label);
        s.workers().forEach(w -> parts.add("Worker " + w));
        s.areas().forEach(a -> parts.add("Area " + a));
        s.flags().forEach(f -> parts.add("Flag #" + f));
        return parts;
    }

    /** Only what was asked for, in one sentence. It names the kind of flags, so a wrong lookup is easy to see. */
    private static String text(Search s, Found found, int asked) {
        if (found.total() == 0) return "Nothing matches in your areas.";
        if (isOneName(s, found, asked)) return found.groups().get(0).name() + ", with " + flags(s, found.groups().get(0).flags()) + ".";
        if (s.show() == Show.FLAGS && asked == 1 && found.total() > 1) return "The " + FIRST.get(s.sort()) + " of " + flags(s, found.total()) + ".";
        return number(s, found);
    }

    /** "Which worker has the most?" is answered with a name, unless two have as many. */
    private static boolean isOneName(Search s, Found found, int asked) {
        List<GroupRow> rows = found.groups();
        return asked == 1 && NAMED.contains(s.show()) && !rows.isEmpty() && (rows.size() == 1 || rows.get(0).flags() != rows.get(1).flags());
    }

    private static String number(Search s, Found found) {
        if (found.total() == 0) return "None in your areas.";
        if (s.show() == Show.FLAGS) return flags(s, found.total()) + ".";
        return count(found.total(), s.show().noun) + (s.show() == Show.SUPERVISORS ? " below you." : ".");
    }

    /** Such as "3 overdue high open flags" or "1 flag in review". */
    private static String flags(Search s, long n) {
        String kind = (s.escalated() ? "reported " : "") + (s.overdue() ? "overdue " : "")
                + (s.severity() == Severity.ANY ? "" : s.severity().name().toLowerCase(Locale.ROOT) + " ");
        return switch (s.state()) {
            case ANY -> count(n, kind + "flag");
            case IN_REVIEW -> count(n, kind + "flag") + " in review";
            case NOT_STARTED -> count(n, kind + "flag") + " nobody has started";
            default -> count(n, kind + s.state().name().toLowerCase(Locale.ROOT) + " flag");
        };
    }

    static String count(long n, String what) {
        String many = what.endsWith("ity") ? what.replaceFirst("y$", "ies") : what + (what.endsWith("s") ? "es" : "s");
        return String.format(Locale.ENGLISH, "%,d ", n) + (n == 1 ? what : many);
    }
}
