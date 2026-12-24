package org.egov.hcm.report.core.config;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/** The service's own wording, one file per language in {@code messages/}. */
public final class Messages {

    static final List<String> LANGUAGES = List.of("en", "fr", "pt");

    private static final Pattern PLACEHOLDER = Pattern.compile("\\{(\\w+)}");
    private static final Map<String, Map<String, String>> TEXTS = LANGUAGES.stream().collect(Collectors.toMap(Function.identity(), Messages::read));

    private Messages() {
    }

    /** All texts of the locale's language; empty when there is no file for it. */
    public static Map<String, String> of(String locale) {
        return TEXTS.getOrDefault(locale == null ? "" : locale.split("[_-]", 2)[0].toLowerCase(Locale.ROOT), Map.of());
    }

    /** One text in the locale's language, else in English, with its {@code {placeholders}} filled. */
    public static String text(String locale, String code, Map<String, String> values) {
        return fill(of(locale).getOrDefault(code, TEXTS.get("en").getOrDefault(code, code)), values);
    }

    /** One of the wordings {@code code}, {@code code_2}, {@code code_3}; {@code turn} picks it. */
    public static String varied(String locale, String code, int turn, Map<String, String> values) {
        List<String> wordings = wordings(code);
        return text(locale, wordings.get(Math.floorMod(turn, wordings.size())), values);
    }

    public static List<String> wordings(String code) {
        return Stream.concat(Stream.of(code), Stream.of(code + "_2", code + "_3").filter(Messages::has)).toList();
    }

    public static boolean has(String code) {
        return TEXTS.get("en").containsKey(code);
    }

    public static String fill(String pattern, Map<String, String> values) {
        return PLACEHOLDER.matcher(pattern).replaceAll(found -> Matcher.quoteReplacement(values.getOrDefault(found.group(1), found.group())));
    }

    public static Set<String> codes(String prefix) {
        return TEXTS.get("en").keySet().stream().filter(code -> code.startsWith(prefix)).collect(Collectors.toUnmodifiableSet());
    }

    private static Map<String, String> read(String language) {
        try (InputStream file = Messages.class.getResourceAsStream("/messages/" + language + ".json")) {
            return Map.copyOf(new JsonMapper().readValue(file, new TypeReference<Map<String, String>>() { }));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
