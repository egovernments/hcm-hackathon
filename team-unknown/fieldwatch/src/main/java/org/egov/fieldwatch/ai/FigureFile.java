package org.egov.fieldwatch.ai;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;
import org.egov.fieldwatch.checks.signals.SignalFile;

/**
 * Numbers of the campaign that users can ask about, and where they are in HCM. figures/visit_results.yaml explains the fields.
 *
 * @param accountsPerQuery for SQL with :accounts, how many accounts are read at a time. Missing: all at once
 * @param sql              one SELECT that gives figure, area and amount for one day
 */
record FigureFile(List<Figure> figures, Integer accountsPerQuery, String sql) {
    /** @param title all that the AI reads about it, with the code */
    record Figure(String code, String title, String one, String many, String heading, String meaning, String words, String byWorker, Map<String, String> including) {
        Figure {
            including = including == null ? Map.of() : including;
        }

        /** Such as "64 visits where the family refused". */
        String count(long n) {
            return String.format(Locale.ENGLISH, "%,d ", n) + (n == 1 ? one : many);
        }

        /** Whether the question uses a word that only this figure has. */
        boolean isNamedIn(String question) {
            return words != null && Pattern.compile("\\b(" + words + ")", Pattern.CASE_INSENSITIVE).matcher(question).find();
        }
    }

    private static final Set<String> VALUES = Set.of("tenant", "campaign", "salt", "day_start", "day_end", "read_until", "accounts", "projects", "area_paths");
    private static final Pattern CODE = Pattern.compile("[a-z][a-z0-9_]{0,59}");
    private static final int LONGEST_TITLE = 200;

    FigureFile {
        figures = figures == null ? List.of() : figures;
    }

    /** What is wrong with the file. Empty when it can run. */
    List<String> problems() {
        List<String> problems = new ArrayList<>(SignalFile.problemsOf(sql, VALUES));
        if (figures.isEmpty()) problems.add("figures is missing");
        Set<String> codes = new HashSet<>();
        for (Figure f : figures) {
            if (f.code() == null || !CODE.matcher(f.code()).matches()) problems.add("code must be a name such as stock_sent");
            if (!codes.add(f.code())) problems.add("The code " + f.code() + " is used twice");
            if (blank(f.title()) || f.title().length() > LONGEST_TITLE) problems.add(f.code() + " needs a title of up to " + LONGEST_TITLE + " characters");
            if (blank(f.one()) || blank(f.many()) || blank(f.heading()) || blank(f.meaning())) problems.add(f.code() + " needs one, many, heading and meaning");
            if (!isPattern(f.words())) problems.add("words of " + f.code() + " is not a regular expression");
        }
        for (Figure f : figures) {
            boolean known = f.byWorker() == null || f.byWorker().equals(Figures.GIVEN) && codes.contains(Figures.GIVEN);
            if (!known) problems.add("by_worker of " + f.code() + " can only be " + Figures.GIVEN);
            if (!codes.containsAll(f.including().keySet())) problems.add("including of " + f.code() + " names a figure that is not in this file");
        }
        return problems;
    }

    private static boolean isPattern(String words) {
        try {
            return words == null || !Pattern.compile(words).matcher("").find();
        } catch (PatternSyntaxException e) {
            return false;
        }
    }

    private static boolean blank(String text) {
        return text == null || text.isBlank();
    }
}
