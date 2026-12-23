package org.egov.calendar.service.area;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.repository.AreaRepository;
import org.egov.calendar.repository.AreaRepository.AreaRow;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.BiPredicate;

/**
 * Finds a place in the area list by a name that may be written differently: first the same name, then a close
 * spelling ("Jamaare" and "Jama'Are", "Danko/Wasagu" and "Wasagu-Danko", "Dambam" and "Damban"), then AI. It only
 * ever picks from the places that are there, under the given parent, so it cannot make a place up.
 */
@Component
@RequiredArgsConstructor
public class AreaNameMatcher {

    /** How a name was found: the same name, a close spelling, or by AI. */
    public enum Method { EXACT, CLOSE, AI }

    public record Match(AreaRow area, Method method) {
    }

    /** Most places AI is asked to choose from at once. */
    static final int MAX_AI_CHOICES = 400;
    /** How alike two spellings must be (0 to 1) to count as close. */
    static final double CLOSE_ENOUGH = 0.8;

    private final AreaRepository areas;
    private final AreaNameAi ai;

    /**
     * The place with this name right under the parent; with no parent, any place of the country at that level
     * (level null: any level). Empty when nothing is close enough or more than one place is.
     *
     * @param useAi false to try only the same name and close spellings
     */
    public Optional<Match> find(String countryKey, AreaRow parent, Integer level, String name, boolean useAi) {
        String key = AreaNames.nameKey(name);
        if (key.isEmpty()) {
            return Optional.empty();
        }
        List<AreaRow> candidates = parent != null ? areas.children(parent.key())
                : areas.allOfCountry(countryKey).stream().filter(a -> level == null ? a.level() > 1 : a.level() == level).toList();
        if (candidates.isEmpty()) {
            return Optional.empty();
        }
        Optional<AreaRow> same = only(candidates, (g, c) -> g.equals(c), key);
        if (same.isPresent()) {
            return same.map(a -> new Match(a, Method.EXACT));
        }
        Optional<AreaRow> close = close(candidates, key);
        if (close.isPresent()) {
            return close.map(a -> new Match(a, Method.CLOSE));
        }
        if (!useAi || candidates.size() > MAX_AI_CHOICES) {
            return Optional.empty();
        }
        List<String> names = candidates.stream().map(AreaRow::name).distinct().toList();
        return ai.choose(name, parent == null ? countryKey : parent.displayPath(), names)
                .flatMap(chosen -> only(candidates, (g, c) -> g.equals(c), AreaNames.nameKey(chosen)))
                .map(a -> new Match(a, Method.AI));
    }

    /** A close spelling, tried rule by rule; a rule counts only when exactly one place passes it. */
    static Optional<AreaRow> close(List<AreaRow> candidates, String key) {
        List<BiPredicate<String, String>> rules = List.of(
                // spaces and punctuation left out: "jamaare" and "jama are"
                (g, c) -> compact(g).equals(compact(c)),
                // the same words in another order: "danko wasagu" and "wasagu danko"
                (g, c) -> new TreeSet<>(words(g)).equals(new TreeSet<>(words(c))),
                // a letter or two different: "dambam" and "damban", "nasarawa eggon" and "nasarawa egon"
                (g, c) -> alike(compact(g), compact(c)) >= CLOSE_ENOUGH,
                // one name is the other with words added: "arewa" and "arewa dandi" (after spelling, so
                // "nasarawa eggon" is not taken for "nasarawa")
                (g, c) -> words(c).containsAll(words(g)) || words(g).containsAll(words(c)));
        for (BiPredicate<String, String> rule : rules) {
            Optional<AreaRow> one = only(candidates, rule, key);
            if (one.isPresent()) {
                return one;
            }
        }
        return Optional.empty();
    }

    private static Optional<AreaRow> only(List<AreaRow> candidates, BiPredicate<String, String> rule, String key) {
        List<AreaRow> hits = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (AreaRow a : candidates) {
            if (rule.test(key, AreaNames.nameKey(a.name())) && seen.add(a.key())) {
                hits.add(a);
            }
        }
        return hits.size() == 1 ? Optional.of(hits.get(0)) : Optional.empty();
    }

    static String compact(String key) {
        return key.replace(" ", "");
    }

    static Set<String> words(String key) {
        return new HashSet<>(Arrays.asList(key.split(" ")));
    }

    /** 1 for the same text, 0 for nothing alike: 1 - (edits needed / longer length). */
    static double alike(String a, String b) {
        if (a.isEmpty() || b.isEmpty()) {
            return 0;
        }
        int[] prev = new int[b.length() + 1];
        int[] cur = new int[b.length() + 1];
        for (int j = 0; j <= b.length(); j++) {
            prev[j] = j;
        }
        for (int i = 1; i <= a.length(); i++) {
            cur[0] = i;
            for (int j = 1; j <= b.length(); j++) {
                int cost = a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1;
                cur[j] = Math.min(Math.min(cur[j - 1] + 1, prev[j] + 1), prev[j - 1] + cost);
            }
            int[] t = prev;
            prev = cur;
            cur = t;
        }
        return 1.0 - (double) prev[b.length()] / Math.max(a.length(), b.length());
    }
}
