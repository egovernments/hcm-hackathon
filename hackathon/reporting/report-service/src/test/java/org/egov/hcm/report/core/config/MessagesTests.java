package org.egov.hcm.report.core.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.regex.MatchResult;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class MessagesTests {

    static final Pattern PLACEHOLDER = Pattern.compile("\\{\\w+}");

    static List<String> placeholders(String text) {
        return PLACEHOLDER.matcher(text).results().map(MatchResult::group).sorted().toList();
    }

    @Test
    void everyLanguageHasTheSameCodesAndPlaceholders() {
        Map<String, String> english = Messages.of("en_IN");
        for (String language : Messages.LANGUAGES) {
            Map<String, String> texts = Messages.of(language);
            assertThat(texts.keySet()).as(language).isEqualTo(english.keySet());
            assertThat(texts).as(language).allSatisfy((code, text) -> {
                assertThat(text).isNotBlank().isEqualTo(text.strip());
                assertThat(placeholders(text)).isEqualTo(placeholders(english.get(code)));
            });
        }
    }

    @Test
    void everyTitleSheetColumnFilterAndValueOfTheTemplatesHasAWordingAndSheetNamesFitExcel() {
        JsonNode config = new JsonMapper().readTree(Path.of("../../hcm_report_templates.json").toFile());
        TreeSet<String> codes = new TreeSet<>(config.at("/templates").findValuesAsString("titleCode"));
        codes.addAll(config.at("/columns").findValuesAsString("labelCode"));
        codes.addAll(config.at("/filters").findValuesAsString("labelCode"));
        codes.addAll(config.at("/valueSets").findValuesAsString("labelCode"));
        List<String> sheets = config.at("/templates").findValuesAsString("nameCode");
        codes.addAll(sheets);
        for (String language : Messages.LANGUAGES) {
            assertThat(Messages.of(language).keySet()).as(language).containsAll(codes);
            assertThat(sheets).as(language).allSatisfy(code -> assertThat(Messages.of(language).get(code)).hasSizeLessThanOrEqualTo(31));
        }
    }

    @Test
    void anUnknownLanguageReadsEnglishAndValuesAreTakenAsTheyAre() {
        Map<String, String> values = Map.of("report", "A $1 {report}");
        assertThat(Messages.text("fr-FR", "HCM_NOTIFY_REPORT_READY_TEXT", values)).isEqualTo("Votre rapport « A $1 {report} » est prêt.");
        assertThat(Messages.text("sw_TZ", "HCM_NOTIFY_REPORT_READY_TEXT", values)).isEqualTo("Your report \"A $1 {report}\" is ready.");
        assertThat(Messages.text(null, "NO_SUCH_CODE", Map.of())).isEqualTo("NO_SUCH_CODE");
    }
}
