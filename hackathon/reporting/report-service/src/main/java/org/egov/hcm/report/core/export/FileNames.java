package org.egov.hcm.report.core.export;

import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public record FileNames(String base, boolean bySheet) {

    private static final Pattern PLACEHOLDER = Pattern.compile("\\{([A-Za-z]+)}");
    private static final Pattern UNSAFE = Pattern.compile("[^\\p{L}\\p{M}\\p{N}._-]+");
    private static final Pattern REPEATED = Pattern.compile("([_.-])[_.-]+");
    private static final int MAX_VALUE = 40;
    private static final int MAX_BASE = 150;
    static final int MAX_NAME = 210;

    public static FileNames of(String pattern, Map<String, String> values, boolean bySheet) {
        Matcher matcher = PLACEHOLDER.matcher(pattern == null ? "" : pattern);
        StringBuilder out = new StringBuilder();
        while (matcher.find()) {
            matcher.appendReplacement(out, Matcher.quoteReplacement(safe(values.get(matcher.group(1)), MAX_VALUE)));
        }
        matcher.appendTail(out);
        String base = safe(out.toString(), MAX_BASE);
        return new FileNames(base.isEmpty() ? "report" : base, bySheet);
    }

    public String forPart(String sheetKey, int part, boolean multipart, String extension) {
        StringBuilder name = new StringBuilder(base);
        if (bySheet) {
            String key = safe(sheetKey, MAX_VALUE);
            if (!key.isEmpty()) {
                name.append('_').append(key);
            }
        }
        if (multipart) {
            name.append("_part").append(part);
        }
        return name.append('.').append(extension).toString();
    }

    public String zipName() {
        return base + ".zip";
    }

    static String safe(String text, int max) {
        if (text == null) {
            return "";
        }
        String cleaned = UNSAFE.matcher(text).replaceAll("_");
        cleaned = REPEATED.matcher(cleaned).replaceAll("$1");
        int start = 0;
        int end = cleaned.length();
        while (start < end && ".-_".indexOf(cleaned.charAt(start)) >= 0) {
            start++;
        }
        while (end > start && ".-_".indexOf(cleaned.charAt(end - 1)) >= 0) {
            end--;
        }
        cleaned = cleaned.substring(start, end);
        if (cleaned.length() > max) {
            int word = cleaned.lastIndexOf('_', max);
            cleaned = cleaned.substring(0, word > max / 2 ? word : max);
            if (Character.isHighSurrogate(cleaned.charAt(cleaned.length() - 1))) {
                cleaned = cleaned.substring(0, cleaned.length() - 1);
            }
            cleaned = cleaned.replaceAll("[._-]+$", "");
        }
        return cleaned;
    }
}
