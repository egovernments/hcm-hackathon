package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.model.ReportFormat;
import org.egov.hcm.report.model.RunnableSpec;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;

class SavedTemplateSearchTests extends ReportFixture {

    static final String TENANT = "tenant.a";

    final String owner = UUID.randomUUID().toString();
    final String peer = UUID.randomUUID().toString();
    final String stranger = UUID.randomUUID().toString();

    @Autowired
    SpecResolver specs;

    @AfterEach
    void removeTemplates() {
        jdbc.sql("DELETE FROM report_template").update();
    }

    ResultActions templates(String action, String user, String tenant, Map<String, Object> body) throws Exception {
        Map<String, Object> request = new HashMap<>(body);
        request.put("RequestInfo", Map.of("apiId", "test-ui", "msgId", "msg-test-01", "userInfo", Map.of("uuid", user,
                "tenantId", tenant, "roles", List.of(Map.of("code", DISTRICT, "tenantId", tenant)))));
        return mvc.perform(post("/report-service/v1/templates/" + action).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(request)));
    }

    String save(String name, String visibility, Map<String, Object> spec) throws Exception {
        return body(templates("_create", owner, TENANT, Map.of("idempotencyKey", "key-" + UUID.randomUUID(),
                "template", Map.of("name", name, "visibility", visibility, "spec", spec))).andExpect(status().isOk()))
                .at("/template/code").asString();
    }

    JsonNode search(String user, String tenant, Map<String, Object> criteria, int limit, int offset) throws Exception {
        Map<String, Object> all = new HashMap<>(criteria);
        all.put("tenantId", tenant);
        return body(templates("_search", user, tenant, Map.of("criteria", all, "limit", limit, "offset", offset)).andExpect(status().isOk()));
    }

    List<String> codes(JsonNode found) {
        return found.get("templates").valueStream().map(t -> t.get("code").asString()).toList();
    }

    List<String> saved(String user, Object... criteria) throws Exception {
        Map<String, Object> all = new HashMap<>(Map.of("contextId", "CTX-A", "visibility", List.of("USER", "TEAM")));
        for (int i = 0; i < criteria.length; i += 2) {
            all.put((String) criteria[i], criteria[i + 1]);
        }
        JsonNode found = search(user, TENANT, all, 100, 0);
        assertThat(found.get("totalCount").asInt()).isEqualTo(found.get("templates").size());
        return codes(found);
    }

    ResultActions get(String user, String tenant, String code) throws Exception {
        return templates("_get", user, tenant, Map.of("tenantId", tenant, "code", code));
    }

    void hidden(String user, String tenant, String code) throws Exception {
        get(user, tenant, code).andExpect(status().isNotFound()).andExpect(jsonPath("$.Errors[0].code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.Errors[0].description").value("No template with this code is available to you."));
    }

    void scope(String user, String tenant, String contextId, String role, String boundary) {
        doReturn(TestScopes.of(tenant, contextId, config.role(role).orElseThrow(), "SMC", 3, boundary))
                .when(scopes).resolve(argThat(i -> i != null && i.uuid().equals(user) && i.tenantId().equals(tenant)), eq(contextId));
    }

    @Test
    void theSameScopeSeesTeamTemplatesOnlyAndAnotherDistrictNeither() throws Exception {
        String user = save("Mine", "USER", spec());
        String team = save("Ours", "TEAM", spec());
        scope(stranger, TENANT, "CTX-A", DISTRICT, "BND_DISTRICT_B1");
        assertThat(saved(owner)).containsExactly(team, user);
        assertThat(saved(peer)).containsExactly(team);
        assertThat(saved(stranger)).isEmpty();
        get(owner, TENANT, user).andExpect(status().isOk());
        get(peer, TENANT, team).andExpect(status().isOk()).andExpect(jsonPath("$.template.owner").value(owner));
        hidden(peer, TENANT, user);
        hidden(stranger, TENANT, user);
        hidden(stranger, TENANT, team);
        hidden(owner, TENANT, "UT-" + UUID.randomUUID());
    }

    @Test
    void anotherTenantSeesNothingEvenAsTheSameUser() throws Exception {
        String team = save("Ours", "TEAM", spec());
        scope(owner, "tenant.b", "CTX-A", DISTRICT, "BND_DISTRICT_A1");
        assertThat(codes(search(owner, "tenant.b", Map.of("contextId", "CTX-A", "visibility", List.of("USER", "TEAM")), 100, 0))).isEmpty();
        hidden(owner, "tenant.b", team);
    }

    @Test
    void getReturnsTheStoredSpecAndColumnsAndSearchTheShortForm() throws Exception {
        String code = save("Mine", "USER", spec());
        get(owner, TENANT, code).andExpect(status().isOk())
                .andExpect(jsonPath("$.template.extends").value("BENEFICIARY_LIST"))
                .andExpect(jsonPath("$.template.spec.contextId").value("CTX-A"))
                .andExpect(jsonPath("$.template.spec.format").value("CSV"))
                .andExpect(jsonPath("$.template.sheets[0].columns", contains("boundary", "beneficiary_id", "cycle", "beneficiary_name")))
                .andExpect(jsonPath("$.template.createdAt").isNotEmpty());
        templates("_get", owner, TENANT, Map.of("tenantId", TENANT, "code", code, "version", 1)).andExpect(status().isOk());
        templates("_get", owner, TENANT, Map.of("tenantId", TENANT, "code", code, "version", 2)).andExpect(status().isNotFound());
        templates("_search", owner, TENANT, Map.of("criteria", Map.of("tenantId", TENANT, "contextId", "CTX-A", "codes", List.of(code))))
                .andExpect(jsonPath("$.totalCount").value(1))
                .andExpect(jsonPath("$.templates[0].name").value("Mine"))
                .andExpect(jsonPath("$.templates[0].spec").doesNotExist())
                .andExpect(jsonPath("$.templates[0].sheets").doesNotExist());
    }

    @Test
    void aReturnedSpecHoldsOnlyTheSentFiltersAndStillResolves() throws Exception {
        String code = save("Users", "USER", Map.of("tenantId", TENANT, "contextId", "CTX-A", "templateCode", "USER_PERFORMANCE",
                "filters", Map.of("date_range", Map.of("from", "2026-03-01"))));
        JsonNode stored = body(get(owner, TENANT, code).andExpect(status().isOk())).at("/template/spec");
        assertThat(stored.get("filters").propertyNames()).containsExactly("date_range");
        RunnableSpec spec = json.treeToValue(stored, RunnableSpec.class).contextId("CTX-A").format(ReportFormat.CSV);
        ResolvedSpec resolved = specs.resolve(spec,
                TestScopes.of(TENANT, "CTX-A", config.role(DISTRICT).orElseThrow(), "SMC", 3, "BND_DISTRICT_A1"));
        assertThat(resolved.templateCode()).isEqualTo("USER_PERFORMANCE");
        assertThat(resolved.filters()).containsKeys("date_range", "measure");
    }

    @Test
    void pagesRunAcrossSystemAndSavedTemplates() throws Exception {
        for (int i = 0; i < 3; i++) {
            save("Mine " + i, "USER", spec());
        }
        Map<String, Object> criteria = Map.of("contextId", "CTX-A");
        List<String> all = codes(search(owner, TENANT, criteria, 100, 0));
        int system = all.size() - 3;
        assertThat(all.subList(system, all.size())).allMatch(code -> code.startsWith("UT-"));
        assertThat(all.subList(0, system)).noneMatch(code -> code.startsWith("UT-"));
        for (int offset : List.of(0, system - 2, system - 1, system, system + 1, system + 3, system + 9)) {
            JsonNode page = search(owner, TENANT, criteria, 2, offset);
            assertThat(page.get("totalCount").asInt()).isEqualTo(all.size());
            assertThat(codes(page)).isEqualTo(all.stream().skip(offset).limit(2).toList());
        }
    }

    @Test
    void filtersApplyToSavedTemplatesAndTagsComeFromTheBase() throws Exception {
        String user = save("Mine", "USER", spec());
        String team = save("Ours", "TEAM", spec());
        var base = config.template("BENEFICIARY_LIST").orElseThrow();
        assertThat(saved(owner, "visibility", List.of("USER"))).containsExactly(user);
        assertThat(saved(owner, "visibility", List.of("TEAM"))).containsExactly(team);
        assertThat(saved(owner, "visibility", List.of("SYSTEM"))).contains("BENEFICIARY_LIST").doesNotContain(user, team);
        assertThat(saved(owner, "codes", List.of(user))).containsExactly(user);
        assertThat(saved(owner, "dataset", base.dataset())).containsExactly(team, user);
        assertThat(saved(owner, "dataset", "coverage")).isEmpty();
        assertThat(saved(owner, "tagCodes", List.of(base.tagCodes().getFirst()))).containsExactly(team, user);
        assertThat(saved(owner, "tagCodes", List.of("NO_SUCH_TAG"))).isEmpty();
    }

    @Test
    void withoutACampaignEveryCampaignOfTheCallerCounts() throws Exception {
        scope(owner, TENANT, "CTX-B", DISTRICT, "BND_DISTRICT_B1");
        scope(peer, TENANT, "CTX-B", DISTRICT, "BND_DISTRICT_A1");
        doReturn(List.of("CTX-A", "CTX-B", "CTX-DENIED")).when(scopes).contexts(any());
        String a = save("In A", "TEAM", spec());
        String b = save("In B", "TEAM", spec("contextId", "CTX-B"));
        Map<String, Object> criteria = Map.of("visibility", List.of("TEAM"));
        assertThat(codes(search(owner, TENANT, criteria, 100, 0))).containsExactly(b, a);
        assertThat(codes(search(peer, TENANT, criteria, 100, 0))).containsExactly(a);
        assertThat(saved(owner)).containsExactly(a);
    }

    @Test
    void losingTheBaseTemplateOrTheCampaignHidesEvenTheOwnTemplate() throws Exception {
        String code = save("Mine", "USER", spec());
        scope(owner, TENANT, "CTX-A", "WAREHOUSE_MANAGER", "BND_DISTRICT_A1");
        assertThat(saved(owner)).isEmpty();
        hidden(owner, TENANT, code);
        scope(owner, TENANT, "CTX-A", DISTRICT, "BND_DISTRICT_B1");
        assertThat(saved(owner)).containsExactly(code);
        doThrow(TemplateSearchTests.denied()).when(scopes).resolve(argThat(i -> i != null && i.uuid().equals(owner)), eq("CTX-A"));
        hidden(owner, TENANT, code);
    }
}
