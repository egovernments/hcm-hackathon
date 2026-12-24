package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

class ReportPreviewTests extends ReportFixture {

    ResultActions preview(String role, Map<String, Object> spec) throws Exception {
        return call("_preview", OWNER, role, Map.of("spec", spec));
    }

    @Test
    void columnsSamplesEstimateAndFilePlanOfASmallReport() throws Exception {
        preview(DISTRICT, spec()).andExpect(status().isOk())
                .andExpect(jsonPath("$.ResponseInfo.msgId").value("msg-test-01"))
                .andExpect(jsonPath("$.preview.sheetKey").value("data"))
                .andExpect(jsonPath("$.preview.synthetic").value(true))
                .andExpect(jsonPath("$.preview.columns[0].code").value("boundary"))
                .andExpect(jsonPath("$.preview.columns[0].repeatValue").value("DISTRICT"))
                .andExpect(jsonPath("$.preview.columns[-1].masked").value(false))
                .andExpect(jsonPath("$.preview.sampleRows", hasSize(5)))
                .andExpect(jsonPath("$.preview.estimate.rows").value(3))
                .andExpect(jsonPath("$.preview.filePlan.parts").value(1))
                .andExpect(jsonPath("$.preview.spec.templateCode").value("BENEFICIARY_LIST"))
                .andExpect(jsonPath("$.preview.advisory").doesNotExist());
    }

    @Test
    void columnsCarryTheirHeadingInTheLanguageOfTheReport() throws Exception {
        preview(NATIONAL, spec("locale", "fr_FR", "sheets", List.of(Map.of("key", "data", "columns", List.of("boundary", "beneficiary_name")))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.preview.columns[?(@.code == 'boundary' && @.repeatValue == 'DISTRICT')].label", contains("District")))
                .andExpect(jsonPath("$.preview.columns[?(@.code == 'beneficiary_name')].label", contains("Nom du bénéficiaire")));
    }

    @Test
    void listedValuesOfTheSampleRowsReadAsWords() throws Exception {
        for (var words : Map.of("en_IN", List.of("Given", "Not eligible", "Referred", "Refused", "Closed household"),
                "fr_FR", List.of("Administré", "Non éligible", "Référé", "Refusé", "Ménage fermé"),
                "pt_MZ", List.of("Administrado", "Não elegível", "Encaminhado", "Recusou", "Casa fechada")).entrySet()) {
            JsonNode rows = body(preview(NATIONAL, spec("locale", words.getKey(), "sheets", List.of(Map.of("key", "data", "columns",
                    List.of("boundary", "administration_status"))))).andExpect(status().isOk())).at("/preview/sampleRows");
            assertThat(rows.valueStream().map(row -> row.get(row.size() - 1).asString())).as(words.getKey()).containsExactlyElementsOf(words.getValue());
        }
    }

    @Test
    void flagsOfTheSampleRowsReadAsYesOrNo() throws Exception {
        JsonNode rows = body(preview(NATIONAL, spec("templateCode", "SMC_CHILDREN_TREATED", "locale", "pt_MZ", "sheets", List.of()))
                .andExpect(status().isOk())).at("/preview/sampleRows");
        assertThat(rows.valueStream().map(row -> row.get(row.size() - 1).asString())).containsOnly("Sim", "Não");
    }

    @Test
    void aRowFilterMustNameASelectedNumberColumn() throws Exception {
        preview(NATIONAL, spec("sheets", List.of(Map.of("key", "data", "columns", List.of("boundary", "cycle"),
                "rowFilter", Map.of("column", "boundary", "op", "LT", "value", 1))))).andExpect(status().isBadRequest());
    }

    @Test
    void theShownQueryHasPlaceholdersAndNoValues() throws Exception {
        String query = body(preview(DISTRICT, spec("boundaryCodes", List.of("BND_DISTRICT_A1"),
                "filters", Map.of("cycle", Map.of("values", List.of(213)), "date_range", Map.of("from", "2026-03-01", "to", "2026-04-30")),
                "sheets", List.of(Map.of("key", "data", "columns", List.of("boundary", "cycle"),
                        "rowFilter", Map.of("column", "cycle", "op", "GE", "value", 987.25))))).andExpect(status().isOk()))
                .at("/preview/query").asString();
        assertThat(query).contains("SELECT", ":String}", ":Array(String)}")
                .doesNotContain("tenant.a", "CTX-A", "BND_", "213", "2026-", "987.25", OWNER);
    }

    @Test
    void personalColumnsAreMaskedAndNoStoredValueIsShown() throws Exception {
        String text = preview(NATIONAL, spec()).andExpect(status().isOk())
                .andExpect(jsonPath("$.preview.columns[-1].masked").value(true))
                .andExpect(jsonPath("$.preview.sampleRows[0][-1]").value("****"))
                .andReturn().getResponse().getContentAsString();
        assertThat(text).doesNotContain("Synthetic Child", "BEN-1", "BND_COUNTRY_A");
    }

    @Test
    void aLargeReportCarriesSuggestionsThatCanBePreviewedAgain() throws Exception {
        Map<String, Object> large = spec("filters", Map.of("date_range", Map.of("from", "2026-03-01", "to", "2026-04-30")));
        ResultActions result = preview(NATIONAL, large).andExpect(status().isOk())
                .andExpect(jsonPath("$.preview.advisory.code").value("LARGE_REPORT"))
                .andExpect(jsonPath("$.preview.advisory.rows").value(5))
                .andExpect(jsonPath("$.preview.advisory.continueAllowed").value(true))
                .andExpect(jsonPath("$.preview.advisory.suggestions[*].kind",
                        contains("NARROW_DATES", "SPLIT_BY_BOUNDARY", "DROP_COLUMNS")));
        for (JsonNode suggestion : body(result).at("/preview/advisory/suggestions")) {
            Map<String, Object> patched = spec("filters", large.get("filters"));
            suggestion.get("specPatch").properties().forEach(e -> patched.put(e.getKey(), e.getValue()));
            preview(NATIONAL, patched).andExpect(status().isOk());
        }
    }

    @Test
    void theResolvedSpecOfEveryTemplateResolvesAgain() throws Exception {
        int checked = 0;
        for (var template : config.templatesFor(DISTRICT)) {
            if (!template.campaignTypes().contains("*") && !template.campaignTypes().contains("SMC")) {
                continue;
            }
            Map<String, Object> request = spec("templateCode", template.code(), "format", "XLSX", "filters", Map.of("cycle", Map.of("values", List.of(1))));
            request.remove("sheets");
            ResultActions first = preview(DISTRICT, request);
            if (first.andReturn().getResponse().getStatus() == 200) {
                preview(DISTRICT, json.convertValue(body(first).at("/preview/spec"), Map.class)).andExpect(status().isOk());
                checked++;
            }
        }
        assertThat(checked).isGreaterThan(3);
    }

    @Test
    void aPreviewCarriesQuestionsAndLeavesOutTheOnesAlreadyAsked() throws Exception {
        List<String> keys = body(preview(DISTRICT, spec()).andExpect(status().isOk())).at("/preview/questions").findValuesAsString("key");
        assertThat(keys).hasSize(3).startsWith("summary");
        assertThat(body(call("_preview", OWNER, DISTRICT, Map.of("spec", spec(), "askedQuestions", keys)).andExpect(status().isOk()))
                .at("/preview/questions").findValuesAsString("key")).doesNotContainAnyElementsOf(keys);
    }

    @Test
    void refusals() throws Exception {
        preview(DISTRICT, spec("boundaryCodes", List.of("BND_DISTRICT_A2"))).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.Errors[0].code").value("OUT_OF_SCOPE"));
        call("_preview", OWNER, DISTRICT, Map.of("spec", spec(), "sheetKey", "other")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.Errors[0].code").value("INVALID_SPEC"));
    }
}
