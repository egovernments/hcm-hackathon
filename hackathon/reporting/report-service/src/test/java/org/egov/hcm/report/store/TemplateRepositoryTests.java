package org.egov.hcm.report.store;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import org.egov.hcm.report.TestContainersConfig;
import org.egov.hcm.report.store.TemplateRepository.Area;
import org.egov.hcm.report.store.TemplateRepository.Inserted;
import org.egov.hcm.report.store.TemplateRepository.NewTemplate;
import org.egov.hcm.report.store.TemplateRepository.Query;
import org.egov.hcm.report.store.TemplateRepository.Template;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DuplicateKeyException;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@Import(TestContainersConfig.class)
class TemplateRepositoryTests {

    static final Instant T0 = Instant.parse("2030-01-01T00:00:00Z");

    @Autowired
    TemplateRepository templates;

    @Autowired
    JsonMapper json;

    final String tenant = "t" + UUID.randomUUID().toString().replace("-", "");
    final String context = "CTX_A";
    final String scope = tenant + ":CTX_A:ROLE_A:BND_DISTRICT_A1";
    final UUID owner = UUID.randomUUID();

    NewTemplate template(String code, UUID who, String visibility, String scopeKey, String key, String hash, Instant at) {
        return new NewTemplate(code, tenant, context, who, visibility, List.of("ROLE_A"), scopeKey, "VISITS_BASE", "visits",
                "Visits by district", json.readTree("{\"templateCode\":\"VISITS_BASE\"}"), key, hash, at);
    }

    @Test
    void savedTemplateStartsAtVersionOneWithEveryField() {
        Inserted in = templates.insertOrGetExisting(template("USR_A1", owner, "USER", scope, "key-00000001", "h", T0));
        Template t = in.template();
        assertThat(in.created()).isTrue();
        assertThat(t.version()).isEqualTo(1);
        assertThat(t.code()).isEqualTo("USR_A1");
        assertThat(t.name()).isEqualTo("Visits by district");
        assertThat(t.visibility()).isEqualTo("USER");
        assertThat(t.roleCodes()).containsExactly("ROLE_A");
        assertThat(t.baseTemplateCode()).isEqualTo("VISITS_BASE");
        assertThat(t.dataset()).isEqualTo("visits");
        assertThat(t.spec().get("templateCode").asString()).isEqualTo("VISITS_BASE");
        assertThat(t.createdAt()).isEqualTo(T0);
        assertThat(t.owner()).isEqualTo(owner);
    }

    @Test
    void sameKeyAndBodyReturnsTheFirstTemplateAndOtherBodyIsFlagged() {
        Template first = templates.insertOrGetExisting(template("USR_A2", owner, "USER", scope, "key-00000002", "h1", T0)).template();
        Inserted same = templates.insertOrGetExisting(template("USR_A3", owner, "USER", scope, "key-00000002", "h1", T0));
        Inserted other = templates.insertOrGetExisting(template("USR_A3", owner, "USER", scope, "key-00000002", "h2", T0));
        assertThat(same.created()).isFalse();
        assertThat(same.sameBody()).isTrue();
        assertThat(same.template().id()).isEqualTo(first.id());
        assertThat(other.sameBody()).isFalse();
        assertThat(templates.findByCode(tenant, "USR_A3")).isEmpty();
    }

    @Test
    void codeIsUniquePerTenantNotPerContext() {
        templates.insertOrGetExisting(template("USR_A4", owner, "USER", scope, "key-00000003", "h", T0));
        assertThatThrownBy(() -> templates.insertOrGetExisting(template("USR_A4", UUID.randomUUID(), "USER", scope, "key-00000004", "h", T0)))
                .isInstanceOf(DuplicateKeyException.class);
        NewTemplate otherContext = new NewTemplate("USR_A4", tenant, "CTX_B", owner, "USER", List.of("ROLE_A"), scope, "VISITS_BASE", "visits",
                "Visits by district", json.readTree("{}"), "key-00000005", "h", T0);
        assertThatThrownBy(() -> templates.insertOrGetExisting(otherContext)).isInstanceOf(DuplicateKeyException.class);
    }

    @Test
    void anotherTenantMayReuseACode() {
        templates.insertOrGetExisting(template("USR_A6", owner, "USER", scope, "key-00000011", "h", T0));
        String other = "z" + tenant;
        Inserted in = templates.insertOrGetExisting(new NewTemplate("USR_A6", other, context, owner, "USER", List.of("ROLE_A"), scope,
                "VISITS_BASE", "visits", "Visits by district", json.readTree("{}"), "key-00000011", "h", T0));
        assertThat(in.created()).isTrue();
        assertThat(templates.findByCode(other, "USR_A6").orElseThrow().tenantId()).isEqualTo(other);
        assertThat(templates.findByCode(tenant, "USR_A6").orElseThrow().tenantId()).isEqualTo(tenant);
    }

    @Test
    void findByCodeReturnsTheRowWithItsContextAndScope() {
        templates.insertOrGetExisting(template("TEAM_A0", owner, "TEAM", scope, "key-00000012", "h", T0));
        Template t = templates.findByCode(tenant, "TEAM_A0").orElseThrow();
        assertThat(t.contextId()).isEqualTo(context);
        assertThat(t.owner()).isEqualTo(owner);
        assertThat(t.visibility()).isEqualTo("TEAM");
        assertThat(t.scopeKey()).isEqualTo(scope);
        assertThat(templates.findByCode("z" + tenant, "TEAM_A0")).isEmpty();
        assertThat(templates.findByCode(tenant, "NO_SUCH")).isEmpty();
    }

    @Test
    void visibleToMatrix() {
        UUID peer = UUID.randomUUID();
        String otherScope = tenant + ":CTX_A:ROLE_A:BND_DISTRICT_B1";
        Template user = templates.insertOrGetExisting(template("USR_V1", owner, "USER", scope, "key-00000006", "h", T0)).template();
        Template team = templates.insertOrGetExisting(template("TEAM_V1", owner, "TEAM", scope, "key-00000007", "h", T0)).template();
        assertThat(user.visibleTo(owner, scope)).isTrue();
        assertThat(user.visibleTo(owner, null)).isTrue();
        assertThat(user.visibleTo(peer, scope)).isFalse();
        assertThat(team.visibleTo(owner, otherScope)).isTrue();
        assertThat(team.visibleTo(peer, scope)).isTrue();
        assertThat(team.visibleTo(peer, otherScope)).isFalse();
        assertThat(team.visibleTo(peer, null)).isFalse();
    }

    @Test
    void searchShowsUserTemplatesToTheOwnerOnly() {
        templates.insertOrGetExisting(template("USR_A5", owner, "USER", scope, "key-00000008", "h", T0));
        UUID peer = UUID.randomUUID();
        assertThat(templates.search(query(owner, scope, null, null, null, 10, 0)).totalCount()).isEqualTo(1);
        assertThat(templates.search(query(peer, scope, null, null, null, 10, 0)).items()).isEmpty();
    }

    @Test
    void searchShowsTeamTemplatesOnlyInTheSameNonNullScopeKey() {
        templates.insertOrGetExisting(template("TEAM_A1", owner, "TEAM", scope, "key-00000009", "h", T0));
        UUID peer = UUID.randomUUID();
        String otherScope = tenant + ":CTX_A:ROLE_A:BND_DISTRICT_B1";
        assertThat(templates.search(query(peer, scope, null, null, null, 10, 0)).totalCount()).isEqualTo(1);
        assertThat(templates.search(query(peer, otherScope, null, null, null, 10, 0)).totalCount()).isZero();
        assertThat(templates.search(query(peer, null, null, null, null, 10, 0)).totalCount()).isZero();
    }

    @Test
    void searchOfAnotherTenantOrContextSeesNothing() {
        templates.insertOrGetExisting(template("TEAM_A2", owner, "TEAM", scope, "key-00000010", "h", T0));
        assertThat(templates.search(new Query("z" + tenant, owner, List.of(area(context, scope)), null, null, null, 10, 0)).totalCount()).isZero();
        assertThat(templates.search(new Query(tenant, owner, List.of(area("CTX_B", scope)), null, null, null, 10, 0)).totalCount()).isZero();
    }

    @Test
    void searchFiltersPagingAndCount() {
        for (int i = 0; i < 3; i++) {
            templates.insertOrGetExisting(template("TEAM_P" + i, owner, i == 2 ? "USER" : "TEAM", scope, "key-0000010" + i, "h", T0.plus(i, ChronoUnit.HOURS)));
        }
        assertThat(templates.search(query(owner, scope, null, null, null, 10, 0)).items()).extracting(Template::code)
                .containsExactly("TEAM_P2", "TEAM_P1", "TEAM_P0");
        Page<Template> page = templates.search(query(owner, scope, null, null, null, 1, 1));
        assertThat(page.totalCount()).isEqualTo(3);
        assertThat(page.items()).extracting(Template::code).containsExactly("TEAM_P1");
        assertThat(templates.search(query(owner, scope, List.of("TEAM_P0", "TEAM_P2"), null, null, 10, 0)).totalCount()).isEqualTo(2);
        assertThat(templates.search(query(owner, scope, null, List.of("TEAM"), null, 10, 0)).totalCount()).isEqualTo(2);
        assertThat(templates.search(query(owner, scope, null, null, "visits", 10, 0)).totalCount()).isEqualTo(3);
        assertThat(templates.search(query(owner, scope, null, null, "other", 10, 0)).totalCount()).isZero();
    }

    @Test
    void searchCoversSeveralContextsEachWithItsOwnScopeKeyAndBases() {
        String scopeB = tenant + ":CTX_B:ROLE_A:BND_DISTRICT_B1";
        templates.insertOrGetExisting(template("TEAM_C1", owner, "TEAM", scope, "key-00000013", "h", T0));
        templates.insertOrGetExisting(new NewTemplate("TEAM_C2", tenant, "CTX_B", owner, "TEAM", List.of("ROLE_A"), scopeB, "STOCK_BASE",
                "stock", "Stock", json.readTree("{}"), "key-00000014", "h", T0.plusSeconds(1)));
        UUID peer = UUID.randomUUID();
        Area a = area(context, scope);
        Area b = new Area("CTX_B", scopeB, List.of("STOCK_BASE"));
        assertThat(templates.search(areas(peer, a, b)).items()).extracting(Template::code).containsExactly("TEAM_C2", "TEAM_C1");
        assertThat(templates.search(areas(peer, a, area("CTX_B", scopeB))).items()).extracting(Template::code).containsExactly("TEAM_C1");
        assertThat(templates.search(areas(peer, new Area(context, scopeB, a.baseTemplateCodes()), b)).items())
                .extracting(Template::code).containsExactly("TEAM_C2");
        assertThat(templates.search(areas(owner, new Area(context, scope, List.of()))).totalCount()).isZero();
        assertThat(templates.search(areas(owner)).totalCount()).isZero();
    }

    static Area area(String contextId, String scopeKey) {
        return new Area(contextId, scopeKey, List.of("VISITS_BASE"));
    }

    Query areas(UUID caller, Area... areas) {
        return new Query(tenant, caller, List.of(areas), null, null, null, 10, 0);
    }

    Query query(UUID caller, String scopeKey, List<String> codes, List<String> visibilities, String dataset, int limit, int offset) {
        return new Query(tenant, caller, List.of(area(context, scopeKey)), codes, visibilities, dataset, limit, offset);
    }
}
