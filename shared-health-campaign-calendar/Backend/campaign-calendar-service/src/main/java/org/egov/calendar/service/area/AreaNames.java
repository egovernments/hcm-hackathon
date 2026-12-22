package org.egov.calendar.service.area;

import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;

/**
 * Turns place names into keys that match however people write them: upper or lower case, extra spaces,
 * hyphens, dots or accents. "Jos-North", "jos  north" and "JOS NORTH" all become "jos north".
 */
public final class AreaNames {

    private AreaNames() {
    }

    public static String nameKey(String name) {
        if (name == null) {
            return "";
        }
        String s = Normalizer.normalize(name, Normalizer.Form.NFKD).replaceAll("\\p{M}", "");
        s = s.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
        return s;
    }

    /** The key of a place from its names, top level first: nigeria/plateau/bassa. */
    public static String pathKey(List<String> names) {
        return names.stream().map(AreaNames::nameKey).collect(Collectors.joining("/"));
    }

    public static String displayPath(List<String> names) {
        return names.stream().map(String::trim).collect(Collectors.joining(" / "));
    }

    /** Number of levels in an area key. */
    public static int level(String areaKey) {
        return areaKey.isEmpty() ? 0 : areaKey.split("/", -1).length;
    }

    /** The ancestor of an area key at a level (1 = country), or the key itself when it is not deeper. */
    public static String ancestorAt(String areaKey, int level) {
        String[] parts = areaKey.split("/", -1);
        if (parts.length <= level) {
            return areaKey;
        }
        return String.join("/", java.util.Arrays.copyOf(parts, level));
    }

    public static String parentKey(String areaKey) {
        int i = areaKey.lastIndexOf('/');
        return i < 0 ? null : areaKey.substring(0, i);
    }

    public static String countryKey(String areaKey) {
        int i = areaKey.indexOf('/');
        return i < 0 ? areaKey : areaKey.substring(0, i);
    }
}
