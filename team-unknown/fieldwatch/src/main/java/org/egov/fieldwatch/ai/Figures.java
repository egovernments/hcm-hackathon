package org.egov.fieldwatch.ai;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.egov.fieldwatch.ai.FigureFile.Figure;
import org.egov.fieldwatch.ai.QuestionModel.Choice;
import org.egov.fieldwatch.ai.QuestionModel.FigureName;
import org.egov.fieldwatch.ai.QuestionModel.Severity;
import org.egov.fieldwatch.ai.QuestionModel.Show;
import org.egov.fieldwatch.ai.QuestionModel.Sort;
import org.egov.fieldwatch.ai.QuestionModel.State;
import org.egov.fieldwatch.checks.signals.SignalFiles;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.stereotype.Component;

/** The numbers of the campaign that can be asked about, from fieldwatch.figure-files. The engine does not start with a file that cannot run. */
@Component
class Figures {
    /** The one that the ready-made question asks about, when the files have it. */
    static final String VISITS = "visits";
    /** The one that is also known for each worker, from the records that the checks use. */
    static final String GIVEN = "given";

    /** No figure says these. A small model takes the nearest number for them, and that would mislead. */
    private static final Pattern NEVER = Pattern.compile("(?i)%|\\b(percent|target|coverage|population|missed|left|remain|balance|side effect|budget|cost)");
    /** We count children and units that were moved. A question about these needs a figure that names them too, as the one about refusing families does. */
    private static final Pattern NOT_ALONE = Pattern.compile("(?i)\\b(famil|household|houses?\\b|sick|stock|tablet|dose|packs?\\b)");

    /** Asks for a number, a place or a day, and not why, what to do or for flags. */
    private static final Pattern ASKS = Pattern.compile("(?i)\\b(how many|number of|where|which areas?|(each|every|per|by) (day|area))\\b");
    private static final Pattern ASKS_ELSE = Pattern.compile("(?i)\\b(why|should|flag|flags|flagged|escalated|overdue|dismissed)\\b");
    private static final Pattern BY_DAY = Pattern.compile("(?i)\\b(each|every|per|by) day\\b");
    private static final Pattern BY_AREA = Pattern.compile("(?i)\\b(where|which areas?|(each|every|per|by) area)\\b");

    private final List<FigureFile> files = new ArrayList<>();

    Figures(@Value("${fieldwatch.figure-files}") Resource[] resources) throws IOException {
        for (Resource r : resources) files.add(SignalFiles.read(r, "Figure file ", FigureFile.class, FigureFile::problems));
        if (all().stream().map(Figure::code).distinct().count() < all().size()) throw new IllegalStateException("Two figure files use the same code");
    }

    List<FigureFile> files() {
        return files;
    }

    List<Figure> all() {
        return files.stream().flatMap(f -> f.figures().stream()).toList();
    }

    Optional<Figure> find(String code) {
        return all().stream().filter(f -> f.code().equals(code)).findFirst();
    }

    /** All that the AI reads about them. */
    List<FigureName> names() {
        return all().stream().map(f -> new FigureName(f.code(), f.title())).toList();
    }

    /**
     * The lookup when the question names one figure, but the AI chose flags or nothing. A small model misses such questions, and an answer about flags
     * would mislead.
     */
    Optional<Choice> missed(Choice c, String question) {
        if (!ASKS.matcher(question).find() || ASKS_ELSE.matcher(question).find()) return Optional.empty();
        Show show = BY_DAY.matcher(question).find() ? Show.DAYS : BY_AREA.matcher(question).find() ? Show.AREAS : Show.TOTAL;
        return fitting("", question).map(f -> new Choice(show, List.of(), State.ANY, Severity.ANY, false, false, c.days(), c.daysAgo(), c.limit(), Sort.USUAL, c.same(),
                show == Show.TOTAL, f.code(), c.lastCampaign()));
    }

    /**
     * The figure to answer with. A word such as "refused" in the question decides, whatever the AI chose. Empty when we have no number for the
     * question, or when it names more than one.
     */
    Optional<Figure> fitting(String chosen, String question) {
        if (NEVER.matcher(question).find()) return Optional.empty();
        List<Figure> named = all().stream().filter(f -> f.isNamedIn(question)).toList();
        if (named.size() == 1) return Optional.of(named.get(0));
        if (named.size() > 1) return named.stream().filter(f -> f.code().equals(chosen)).findFirst();
        Matcher other = NOT_ALONE.matcher(question);
        return find(chosen).filter(f -> !other.find() || f.title().toLowerCase(Locale.ROOT).contains(other.group().toLowerCase(Locale.ROOT)));
    }
}
