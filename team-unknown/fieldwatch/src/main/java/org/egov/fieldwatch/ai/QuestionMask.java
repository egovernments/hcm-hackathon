package org.egov.fieldwatch.ai;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Takes our data out of a question before a model reads it. Worker codes, flag numbers, areas and days become {WORKER}, {FLAG}, {AREA}
 * and {DATE}, and stay here, where the engine uses them itself. Other codes, long numbers, addresses and capitalised words that may be
 * names become {HIDDEN}. A name typed in small letters cannot be recognised, so the page asks people not to type names.
 */
final class QuestionMask {
    /** What was taken out. areas are area paths or parts of one, without the slashes at the ends. */
    record Masked(String text, List<String> workers, List<Long> flags, List<String> areas, List<String> hidden, List<AskedDays> days) {
        /** Whether it names a worker, an area or a flag. */
        boolean hasSubject() {
            return !workers.isEmpty() || !areas.isEmpty() || !flags.isEmpty();
        }

        /** Codes that are no worker, flag or area of this user, such as an area of somebody else. */
        List<String> unknownCodes() {
            return hidden.stream().filter(w -> CODE.matcher(w).matches()).toList();
        }
    }

    private static final String LETTER = "[\\p{L}\\p{M}\\p{Nd}_]";
    private static final String REST = "(?<email>\\S+@\\S+)"
            + "|(?<days>(?<!" + LETTER + ")" + AskedDays.PATTERN + "(?!" + LETTER + "))"
            + "|(?<worker>(?<!" + LETTER + ")W-[\\p{L}\\p{Nd}-]*[\\p{L}\\p{Nd}])"
            + "|(?<flag>#\\s?\\p{Nd}{1,18}|(?<!" + LETTER + ")flag\\s+(?:no\\.?\\s*|number\\s*)?\\p{Nd}{1,18})"
            + "|(?<word>" + LETTER + "(?:[\\p{L}\\p{M}\\p{Nd}_/'’-]*" + LETTER + ")?/?)";
    private static final Pattern SHORT_NUMBER = Pattern.compile("\\p{Nd}{1,2}(st|nd|rd|th|h)?");
    private static final Pattern HAS_DIGIT = Pattern.compile(".*\\p{Nd}.*");
    private static final Pattern CODE = Pattern.compile("(?=.*\\p{L})(?=.*[\\p{Nd}/])[^@\\s]+");
    /** Words that people often write with a capital letter and that are not names. */
    private static final Set<String> COMMON = Set.of(("a all an and any are area areas block by can children close closed compare could count "
            + "deliveries delivery did dismissed district do does escalated fieldwatch find flag flags for from get give had has have help high how i "
            + "in is it its just last late list low many me medium medicine most my new no now of on only open or our please problem problems records reported same severity "
            + "should show stock summarise summary supervisor supervisors sync tell that the their there these this those to today top ward wards was we were what "
            + "when where which who whose why will with worker workers would yesterday "
            + "absences absent campaign day days each eligible every families home households medicines number referrals referred refusal refusals refused "
            + "registered returned returns sent since tablets total treated visit visited visits "
            + "combien comment dans liste les montre montrez où pourquoi quand que quel quelle quelles quels qui quoi signalements "
            + "monday tuesday wednesday thursday friday saturday sunday").split(" "));

    private final Set<String> harmless;
    private final boolean hasPlaces;
    private final boolean hasNames;
    private final Pattern parts;

    /**
     * One for all questions of a talk, because a whole state has thousands of area names.
     *
     * @param places area codes in the user's own areas, so they are recognised however they are typed
     * @param workers names of the workers in those areas, so that one is recognised too
     * @param titles titles of our rules. Their words are sent anyway, so "Night visits" may start with a capital letter.
     */
    QuestionMask(Collection<String> places, Collection<String> workers, Collection<String> titles) {
        this.harmless = titles.stream().flatMap(t -> Arrays.stream(t.toLowerCase(Locale.ROOT).split("[^\\p{L}\\p{M}]+"))).collect(Collectors.toSet());
        harmless.addAll(COMMON);
        String known = anyOf(places.stream().filter(p -> !p.isBlank() && !p.chars().allMatch(Character::isDigit)));
        String names = anyOf(workers.stream());
        this.hasPlaces = !known.isEmpty();
        this.hasNames = !names.isEmpty();
        // "d1/xx" is not d1: half a path would give too wide an answer.
        String place = known.isEmpty() ? "" : "(?<!" + LETTER + ")(?<place>(?:" + known + ")(?:/(?:" + known + "))*)/?(?!/?" + LETTER + ")|";
        String name = names.isEmpty() ? "" : "(?<!" + LETTER + ")(?<name>" + names + ")(?!" + LETTER + ")|";
        this.parts = Pattern.compile(place + name + REST, Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    }

    /** The longest first, so that a value which starts with another one is found whole. */
    private static String anyOf(Stream<String> values) {
        return values.sorted(Comparator.comparingInt(String::length).reversed()).map(Pattern::quote).collect(Collectors.joining("|"));
    }

    Masked mask(String question) {
        Matcher m = parts.matcher(question.strip());
        Masked found = new Masked("", new ArrayList<>(), new ArrayList<>(), new ArrayList<>(), new ArrayList<>(), new ArrayList<>());
        StringBuilder text = new StringBuilder();
        while (m.find()) m.appendReplacement(text, Matcher.quoteReplacement(replace(m, found)));
        m.appendTail(text);
        return new Masked(text.toString(), found.workers(), found.flags(), found.areas(), found.hidden(), found.days());
    }

    private String replace(Matcher m, Masked found) {
        if (hasPlaces && m.group("place") != null) {
            found.areas().add(m.group("place"));
            return "{AREA}";
        }
        if (hasNames && m.group("name") != null) {
            found.workers().add(m.group("name"));
            return "{WORKER}";
        }
        if (m.group("worker") != null) {
            found.workers().add(m.group("worker"));
            return "{WORKER}";
        }
        if (m.group("flag") != null) {
            found.flags().add(Long.parseLong(m.group("flag").replaceAll("\\P{Nd}", "")));
            return "{FLAG}";
        }
        if (m.group("days") != null) {
            Optional<AskedDays> days = AskedDays.read(m);
            days.ifPresent(found.days()::add);
            if (days.isPresent()) return "{DATE}";
        }
        String word = m.group();
        if (m.group("email") == null && isHarmless(word)) return word;
        found.hidden().add(word);
        return "{HIDDEN}";
    }

    private boolean isHarmless(String word) {
        String small = word.toLowerCase(Locale.ROOT).replaceFirst("['’]s$", "");
        if (HAS_DIGIT.matcher(word).matches()) return SHORT_NUMBER.matcher(small).matches();
        return word.equals(word.toLowerCase(Locale.ROOT)) || harmless.contains(small);
    }
}
