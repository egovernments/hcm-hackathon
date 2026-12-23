package org.egov.fieldwatch.ai;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Stream;
import org.egov.fieldwatch.ai.Asker.Found;
import org.egov.fieldwatch.ai.Asker.Suggestion;
import org.egov.fieldwatch.ai.QuestionModel.About;
import org.egov.fieldwatch.ai.QuestionModel.Choice;
import org.egov.fieldwatch.ai.QuestionModel.RuleName;
import org.egov.fieldwatch.ai.QuestionModel.Severity;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.Sort;
import org.egov.fieldwatch.ai.QuestionModel.State;
import org.egov.fieldwatch.config.Limits;

/**
 * Questions that need no AI, each with its lookup. Which ones are offered, and about whom, comes from the flags the user may see now.
 * The id is the name, and for a question with %s also what it is about: "WORKER:W-1". It is only a filter, so a made-up id shows nothing more.
 */
enum ReadyMade {
    FIRST("What should I check first?", Show.FLAGS, State.OPEN),
    OVERDUE("Which flags are overdue?", Show.FLAGS, State.OPEN),
    SUPERVISORS("Which supervisors below me are falling behind?", Show.SUPERVISORS, State.OPEN),
    WORKER("What happened with %s?", Show.FLAGS, State.ANY),
    PROBLEM("Who has the most flags for \"%s\"?", Show.WORKERS, State.ANY),
    AREA("What is open in %s?", Show.FLAGS, State.OPEN),
    SUBAREAS("How do my areas compare?", Show.SUBAREAS, State.OPEN),
    INSIDE("How do the areas in %s compare?", Show.SUBAREAS, State.OPEN),
    DAYS("How many flags came up each day?", Show.DAYS, State.ANY),
    REASONS("Why are flags dismissed?", Show.DISMISSAL_REASONS, State.DISMISSED),
    WORKERS("Which workers have the most open flags?", Show.WORKERS, State.OPEN),
    AREAS("Which areas have the most open flags?", Show.AREAS, State.OPEN),
    PROBLEMS("Which problems come up most?", Show.PROBLEMS, State.ANY),
    VISITS("How many visits were recorded?", Show.TOTAL, State.ANY);

    /** What there is to ask about: the worker, rule and area with the most open flags, and how much of the rest there is. */
    record Now(long overdue, long dismissed, long areas, long days, String worker, String rule, String area) {}

    /** One question, and what it is about, or null. */
    record Asked(ReadyMade question, String about) {
        Choice choice() {
            return new Choice(question.show, question == PROBLEM ? List.of(about) : List.of(), question.state, Severity.ANY, false, question == OVERDUE,
                    0, 0, 0, Sort.USUAL, false, question == VISITS, question == VISITS ? About.VISITS : About.FLAGS, false);
        }

        QuestionMask.Masked subject() {
            return new QuestionMask.Masked(null, question == WORKER ? List.of(about) : List.of(), List.of(),
                    question == AREA || question == INSIDE ? List.of(about.replaceAll("^/+|/+$", "")) : List.of(), List.of(), List.of());
        }
    }


    private final String text;
    private final Show show;
    private final State state;

    ReadyMade(String text, Show show, State state) {
        this.text = text;
        this.show = show;
        this.state = state;
    }

    static Optional<Asked> find(String id) {
        String[] parts = id.split(":", 2);
        String about = parts.length < 2 || parts[1].isBlank() ? null : parts[1];
        return Arrays.stream(values()).filter(q -> q.name().equals(parts[0]) && q.text.contains("%s") == (about != null)).findFirst().map(q -> new Asked(q, about));
    }

    static List<Suggestion> offer(Now now, boolean hasVisits, boolean hasSupervisors, List<RuleName> rules) {
        List<Suggestion> offer = new ArrayList<>(List.of(FIRST.plain()));
        if (now.overdue > 0) offer.add(OVERDUE.plain());
        if (hasVisits) offer.add(VISITS.plain());
        if (hasSupervisors) offer.add(SUPERVISORS.plain());
        if (now.worker != null) offer.add(WORKER.about(now.worker, now.worker));
        rules.stream().filter(r -> r.rule().equals(now.rule)).forEach(r -> offer.add(PROBLEM.about(r.rule(), r.title())));
        if (now.area != null) offer.add(AREA.about(now.area, now.area));
        if (now.areas > 1) offer.add(SUBAREAS.plain());
        if (now.days > 1) offer.add(DAYS.plain());
        if (now.dismissed > 0) offer.add(REASONS.plain());
        return offer;
    }

    /** What to ask after an answer: a closer look at its first rows. Somebody with supervisors below can go down more than one level. */
    static List<Suggestion> next(Show show, boolean aboutWorker, boolean deeper, Found found, List<RuleName> rules) {
        Function<Stream<String>, Stream<Suggestion>> workers = w -> w.map(name -> WORKER.about(name, name));
        Stream<String> names = found.groups().stream().map(Asker.GroupRow::name);
        return (switch (show) {
            case FLAGS -> aboutWorker ? Stream.<Suggestion>empty() : workers.apply(found.flags().stream().map(Asker.FlagRow::worker).filter(w -> w != null).distinct());
            case WORKERS -> workers.apply(names);
            case SUBAREAS -> names.map(name -> (deeper ? INSIDE : AREA).about(name, name));
            case AREAS -> names.map(name -> AREA.about(name, name));
            case PROBLEMS -> names.flatMap(title -> rules.stream().filter(r -> r.title().equals(title)).limit(1)).map(r -> PROBLEM.about(r.rule(), r.title()));
            default -> Stream.<Suggestion>empty();
        }).limit(Limits.current().ai().readyMadeNext()).toList();
    }

    private Suggestion plain() {
        return new Suggestion(name(), text);
    }

    private Suggestion about(String id, String label) {
        return new Suggestion(name() + ":" + id, text.formatted(label));
    }
}
