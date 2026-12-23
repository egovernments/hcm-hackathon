package org.egov.calendar.service.area;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;

/**
 * Reads an HCM boundary code as a place. HCM builds codes as HIERARCHY_COUNTRY, then one number per level below the
 * country, then the boundary's name with spaces and punctuation as "_":
 * {@code NIGERIA_NI_02_01_03_02_03_ZHIBU_AGUMA_WOMWUA} is "Zhibu Aguma Womwua", the 3rd place under
 * {@code NIGERIA_NI_02_01_03_02}. A code without numbers is the country itself.
 *
 * @param numbers  one number per level below the country (empty for the country)
 * @param name     the name in the code, or null when the code holds none (HCM can leave names out of codes)
 */
public record HcmBoundaryCode(String code, String prefix, List<String> numbers, String name) {

    public static HcmBoundaryCode parse(String code) {
        String c = code == null ? "" : code.trim();
        String[] parts = c.split("_", -1);
        int first = -1;
        for (int i = 0; i < parts.length; i++) {
            if (isNumber(parts[i])) {
                first = i;
                break;
            }
        }
        if (first < 0) {
            return new HcmBoundaryCode(c, c, List.of(), null);
        }
        List<String> numbers = new ArrayList<>();
        int i = first;
        while (i < parts.length && isNumber(parts[i])) {
            numbers.add(parts[i]);
            i++;
        }
        String name = Arrays.stream(parts, i, parts.length).filter(p -> !p.isEmpty())
                .map(HcmBoundaryCode::word).collect(Collectors.joining(" "));
        return new HcmBoundaryCode(c, String.join("_", Arrays.asList(parts).subList(0, first)), List.copyOf(numbers),
                name.isEmpty() ? null : name);
    }

    /** The country, a code with no numbers. */
    public boolean isCountry() {
        return numbers.isEmpty();
    }

    /** Its level: 1 for the country, 2 for the level under it, ... */
    public int level() {
        return numbers.size() + 1;
    }

    /** Its position, for example "02_01_03". */
    public String numberPath() {
        return String.join("_", numbers);
    }

    /** Its parent's position; "" for a place right under the country. */
    public String parentNumberPath() {
        return numbers.isEmpty() ? null : String.join("_", numbers.subList(0, numbers.size() - 1));
    }

    /** The first word of the code ("NIGERIA" in NIGERIA_NI_...), which names the hierarchy and usually the country. */
    public String firstWord() {
        int u = prefix.indexOf('_');
        return u < 0 ? prefix : prefix.substring(0, u);
    }

    private static boolean isNumber(String s) {
        return !s.isEmpty() && s.chars().allMatch(Character::isDigit);
    }

    private static String word(String w) {
        String lower = w.toLowerCase(Locale.ROOT);
        return Character.toUpperCase(lower.charAt(0)) + lower.substring(1);
    }
}
