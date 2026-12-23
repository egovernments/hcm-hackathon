package org.egov.hcm.report.core.chat;

import java.util.HashSet;
import java.util.List;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;

public final class Grounding {

    private static final Pattern NUMBER = Pattern.compile("\\d+(?:[.,]\\d+)*");
    private static final Pattern CONTROL = Pattern.compile("[\\s\\p{Cntrl}]+");

    private Grounding() {
    }

    public static List<String> numbers(String text) {
        return NUMBER.matcher(text).results().map(MatchResult::group).toList();
    }

    public static boolean grounded(String text, String source) {
        return new HashSet<>(numbers(source)).containsAll(numbers(text));
    }

    public static String plain(String text, int max) {
        String line = text == null ? "" : CONTROL.matcher(text).replaceAll(" ").strip();
        return line.length() <= max ? line : line.substring(0, max - 1).stripTrailing() + "…";
    }
}
