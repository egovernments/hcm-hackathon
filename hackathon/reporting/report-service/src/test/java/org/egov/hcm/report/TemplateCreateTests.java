package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.startsWith;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.core.scope.TestScopes;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

class TemplateCreateTests extends ReportFixture {

    static final String SCOPE_KEY = "tenant.a|CTX-A|DISTRICT_SUPERVISOR|BND_DISTRICT_A1";

    final String owner = UUID.randomUUID().toString();
    final String key = "key-" + UUID.randomUUID();

    @AfterEach
    void removeTemplates() {
        jdbc.sql("DELETE FROM report_template").update();
    }

    ResultActions create(String user, String role, String key, String name, String visibility, Map<String, Object> spec) throws Exception {
        Map<String, Object> template = Map.of("name", name, "visibility", visibility, "spec", spec);
        return mvc.perform(post("/report-service/v1/templates/_create").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("RequestInfo", info(user, role), "idempotencyKey", key, "template", template))));
    }

    ResultActions create(String visibility, Map<String, Object> spec) throws Exception {
        return create(owner, DISTRICT, key, "My list", visibility, spec);
    }

    static Map<String, Object> without(Map<String, Object> spec, String... keys) {
        Map<String, Object> copy = new LinkedHashMap<>(spec);
        List.of(keys).forEach(copy::remove);
        return copy;
    }

    void refused(ResultActions result, int status, String code, String param, String value) throws Exception {
        result.andExpect(status().is(status)).andExpect(jsonPath("$.Errors[0].code").value(code))
                .andExpect(jsonPath("$.Errors[0].params." + param).value(value));
        assertThat(saved()).isZero();
    }

    long saved() {
        return jdbc.sql("SELECT count(*) FROM report_template WHERE owner_uuid = :owner").param("owner", UUID.fromString(owner))
                .query(Long.class).single();
    }

    List<Map<String, Object>> audited() {
        return jdbc.sql("SELECT * FROM audit_event WHERE object_id IN (SELECT code FROM report_template)")
                .query().listOfRows();
    }

    @Test
    void aSavedTemplateCarriesResolvedValuesAndTheChosenColumns() throws Exception {
        Map<String, Object> spec = without(spec("filters", Map.of("cycle", Map.of("values", List.of(1)))), "format");
        ResultActions result = create("USER", spec).andExpect(status().isOk())
                .andExpect(jsonPath("$.template.code", startsWith("UT-")))
                .andExpect(jsonPath("$.template.version").value(1))
                .andExpect(jsonPath("$.template.tenantId").value("tenant.a"))
                .andExpect(jsonPath("$.template.visibility").value("USER"))
                .andExpect(jsonPath("$.template.extends").value("BENEFICIARY_LIST"))
                .andExpect(jsonPath("$.template.name").value("My list"))
                .andExpect(jsonPath("$.template.dataset").value(config.template("BENEFICIARY_LIST").orElseThrow().dataset()))
                .andExpect(jsonPath("$.template.owner").value(owner))
                .andExpect(jsonPath("$.template.scopeKey").value(SCOPE_KEY))
                .andExpect(jsonPath("$.template.enabled").value(true))
                .andExpect(jsonPath("$.template.filters", hasItem("cycle")))
                .andExpect(jsonPath("$.template.sheets[0].nameCode").isNotEmpty())
                .andExpect(jsonPath("$.template.sheets[0].columns", contains("boundary", "beneficiary_id", "cycle", "beneficiary_name")))
                .andExpect(jsonPath("$.template.formats", hasItem("CSV")))
                .andExpect(jsonPath("$.template.createdAt").isNotEmpty())
                .andExpect(jsonPath("$.template.titleCode").doesNotExist());
        JsonNode template = body(result).get("template");
        assertThat(template.get("spec")).isEqualTo(json.valueToTree(spec));
        List<Map<String, Object>> rows = audited();
        assertThat(rows).hasSize(1);
        assertThat(rows.getFirst()).containsEntry("action", "TEMPLATE_CREATED").containsEntry("object_type", "TEMPLATE")
                .containsEntry("object_id", template.get("code").asString()).containsEntry("scope_key", SCOPE_KEY)
                .containsEntry("outcome", "SUCCESS");
        assertThat(rows.getFirst().get("detail").toString()).doesNotContain("My list");
    }

    @Test
    void theReturnedSpecRunsAsAReport() throws Exception {
        Map<String, Object> spec = new HashMap<>(json.convertValue(body(create("USER", spec())).at("/template/spec"), Map.class));
        call("_create", owner, DISTRICT, Map.of("spec", spec, "idempotencyKey", key)).andExpect(status().isOk())
                .andExpect(jsonPath("$.run.templateCode").value("BENEFICIARY_LIST"));
    }

    @Test
    void theSameKeyAndBodyGivesOneTemplateAndAnotherBodyAConflict() throws Exception {
        String code = body(create("USER", spec()).andExpect(status().isOk())).at("/template/code").asString();
        create("USER", spec()).andExpect(status().isOk()).andExpect(jsonPath("$.template.code").value(code));
        for (ResultActions other : List.of(create(owner, DISTRICT, key, "Other name", "USER", spec()), create("TEAM", spec()),
                create("USER", spec("format", "XLSX")))) {
            other.andExpect(status().isConflict()).andExpect(jsonPath("$.Errors[0].code").value("IDEMPOTENCY_KEY_CONFLICT"))
                    .andExpect(jsonPath("$.Errors[0].params.idempotencyKey").value(key));
        }
        assertThat(saved()).isEqualTo(1);
        assertThat(audited()).hasSize(1);
        String peer = body(create(UUID.randomUUID().toString(), DISTRICT, key, "My list", "USER", spec()).andExpect(status().isOk()))
                .at("/template/code").asString();
        assertThat(peer).isNotEqualTo(code);
    }

    @Test
    void aBoundaryOutsideTheScopeIsRefusedAndAudited() throws Exception {
        ResultActions result = create("USER", spec("boundaryCodes", List.of("BND_DISTRICT_B1"))).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.Errors[0].code").value("OUT_OF_SCOPE"));
        assertThat(saved()).isZero();
        assertThat(jdbc.sql("SELECT * FROM audit_event WHERE correlation_id = :id")
                .param("id", body(result).at("/ResponseInfo/correlationId").asString()).query().listOfRows()).singleElement().satisfies(row -> assertThat(row).containsEntry("action", "SCOPE_REFUSED")
                .containsEntry("object_type", "TEMPLATE").containsEntry("outcome", "REFUSED"));
    }

    @Test
    void aNarrowedTemplateKeepsTheScopeKeyOfTheCaller() throws Exception {
        create("TEAM", spec("boundaryCodes", List.of("BND_POST_A1"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.template.scopeKey").value(SCOPE_KEY))
                .andExpect(jsonPath("$.template.spec.boundaryCodes", contains("BND_POST_A1")));
    }

    @Test
    void teamNeedsTheShareFeatureAndUserDoesNot() throws Exception {
        doReturn(TestScopes.of("tenant.a", "CTX-A", config.role("WAREHOUSE_MANAGER").orElseThrow(), "SMC", 3, "BND_DISTRICT_A1"))
                .when(scopes).resolve(argThat(i -> i != null && i.roles().contains("WAREHOUSE_MANAGER")), eq("CTX-A"));
        Map<String, Object> stock = without(spec("templateCode", "STOCK_RECONCILIATION"), "sheets");
        refused(create(owner, "WAREHOUSE_MANAGER", key, "Stock", "TEAM", stock), 403, "FEATURE_NOT_ALLOWED", "feature", "SHARE");
        refused(create(owner, "WAREHOUSE_MANAGER", key, "Stock", "USER", spec()), 403, "FEATURE_NOT_ALLOWED", "templateCode", "BENEFICIARY_LIST");
        create(owner, "WAREHOUSE_MANAGER", key, "Stock", "USER", stock).andExpect(status().isOk());
    }

    @Test
    void onlyAValidSpecOnAnEnabledSystemTemplateIsSaved() throws Exception {
        refused(create("USER", without(spec(), "templateCode")), 400, "INVALID_SPEC", "field", "templateCode");
        refused(create("USER", spec("templateCode", "NO_SUCH_TEMPLATE")), 400, "INVALID_SPEC", "field", "templateCode");
        refused(create("USER", spec("templateCode", "SUPERVISION_CHECKLIST")), 400, "INVALID_SPEC", "field", "templateCode");
        refused(create("USER", spec("specRef", "ref-1")), 400, "INVALID_SPEC", "field", "specRef");
        refused(create("USER", spec("filters", Map.of("no_such", Map.of("values", List.of(1))))), 400, "INVALID_SPEC", "field", "filters.no_such");
        refused(create("USER", spec("sheets", List.of(Map.of("key", "data", "columns", List.of("no_such"))))), 400, "INVALID_SPEC",
                "field", "sheets[0].columns[0]");
        refused(create("USER", spec("dataset", "coverage")), 400, "INVALID_SPEC", "field", "dataset");
        String other = create(UUID.randomUUID().toString(), DISTRICT, key, "Base", "TEAM", spec()).andReturn().getResponse().getContentAsString();
        refused(create("USER", spec("templateCode", json.readTree(other).at("/template/code").asString())), 400, "INVALID_SPEC",
                "field", "templateCode");
    }

    @Test
    void aFormatTheBaseDoesNotOfferIsRefused() throws Exception {
        var base = config.templates().stream().filter(t -> t.enabled() && !t.output().formats().contains("PDF")).findFirst().orElseThrow();
        refused(create("USER", without(spec("templateCode", base.code(), "format", "PDF"), "sheets")), 400, "INVALID_SPEC", "field", "format");
    }

    @Test
    void theNameMustBeReadable() throws Exception {
        for (String name : List.of("   ", "two\nlines", "nul\u0000")) {
            refused(create(owner, DISTRICT, key, name, "USER", spec()), 400, "INVALID_REQUEST", "field", "template.name");
        }
        create(owner, DISTRICT, key, "", "USER", spec()).andExpect(status().isBadRequest());
    }

    @Test
    void anotherTenantOrACampaignWithoutAccessIsDenied() throws Exception {
        for (Map<String, Object> spec : List.of(spec("tenantId", "tenant.b"), spec("contextId", "CTX-OTHER"))) {
            create("USER", spec).andExpect(status().isForbidden()).andExpect(jsonPath("$.Errors[0].code").value("SCOPE_DENIED"));
        }
        assertThat(saved()).isZero();
    }
}
