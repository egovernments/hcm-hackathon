package org.egov.hcm.report.core.chat;

import java.util.Map;

/** The chat's own sentences, by message code. */
final class ChatWording {

    private static final Map<String, String> TEXTS = Map.of(
            "HCM_CHAT_PAST_REPORT", "Yes. The report \"{report}\" for {areas} was created on {date} as {format}.",
            "HCM_CHAT_ALL_AREAS", "all your areas",
            "HCM_CHAT_NONE_SAVED", "No report is saved yet. Shall I make one for you?",
            "HCM_CHAT_NONE_LIKE_IT", "No saved or earlier report matches that. Shall I make one for you?",
            "HCM_CHAT_MAKE_IT", "Yes, make this report");

    private ChatWording() {
    }

    static String text(String code) {
        return text(code, Map.of());
    }

    static String text(String code, Map<String, String> values) {
        String text = TEXTS.get(code);
        for (Map.Entry<String, String> value : values.entrySet()) {
            text = text.replace("{" + value.getKey() + "}", value.getValue());
        }
        return text;
    }
}
