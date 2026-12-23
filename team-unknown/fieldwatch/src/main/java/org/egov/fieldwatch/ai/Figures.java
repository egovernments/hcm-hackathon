package org.egov.fieldwatch.ai;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.egov.fieldwatch.ai.FigureFile.Figure;
import org.egov.fieldwatch.ai.QuestionModel.FigureName;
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
