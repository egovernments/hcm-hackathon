package org.egov.fieldwatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.http.HttpMethod;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.filter.FormContentFilter;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/** What anyone on the internet can do before signing in, and what odd requests get. */
@SpringBootTest
@AutoConfigureMockMvc
class PublicCallsTest {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) throws IOException {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        registry.add("spring.datasource.url", () -> postgres.getJdbcUrl("postgres", "postgres"));
        registry.add("fieldwatch.auth.users", () -> TestUsers.all() + ",tester:" + TestUsers.hash());
    }

    @Autowired MockMvc mvc;
    @Autowired RequestMappingHandlerMapping requestMappingHandlerMapping;
    @Autowired ApplicationContext context;

    @Test
    void onlyHealthAndSignInAreOpen() throws Exception {
        List<String> open = new ArrayList<>();
        for (var call : requestMappingHandlerMapping.getHandlerMethods().entrySet()) {
            if (!call.getValue().getBeanType().getPackageName().startsWith("org.egov.fieldwatch")) continue;
            for (RequestMethod method : call.getKey().getMethodsCondition().getMethods()) {
                for (String path : call.getKey().getPatternValues()) {
                    int status = mvc.perform(request(HttpMethod.valueOf(method.name()), path, 1, 1)).andReturn().getResponse().getStatus();
                    if (status != 401) open.add(method + " " + path);
                }
            }
        }
        assertThat(open).containsExactlyInAnyOrder("GET /health", "POST /api/login");
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/flags", "/%61pi/flags", "/api/%66lags", "/api;x=1/flags", "/api/flags;x=1", "/api/login/../flags"})
    void noSpellingOfThePathSkipsSignIn(String path) throws Exception {
        mvc.perform(get(URI.create(path))).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.code").value("SIGN_IN"));
    }

    @Test
    void aMadeUpProxyPrefixDoesNotSkipSignIn() throws Exception {
        mvc.perform(get("/api/flags").header("X-Forwarded-Prefix", "/a//b")).andExpect(status().isUnauthorized());
    }

    @Test
    void aBrowserCanSignInFromOurOwnHttpsAddress() throws Exception {
        // The sandbox ends https before the engine and sends the real address in these headers.
        var signIn = post("/api/login").header("X-Forwarded-Proto", "https").header("X-Forwarded-Host", "engine.example.org")
                .contentType("application/json").content(TestUsers.body("s1", TestUsers.PASSWORD));
        mvc.perform(signIn.header("Origin", "https://engine.example.org")).andExpect(status().isOk());
    }

    @Test
    void aPageOnAnotherSiteCannotSignIn() throws Exception {
        mvc.perform(post("/api/login").header("X-Forwarded-Proto", "https").header("X-Forwarded-Host", "engine.example.org")
                .header("Origin", "https://other.example.org").contentType("application/json")
                .content(TestUsers.body("s1", TestUsers.PASSWORD))).andExpect(status().isForbidden());
    }

    @Test
    void wrongPasswordsDoNotLockTheJudgesOut() throws Exception {
        for (int i = 0; i < 6; i++) {
            mvc.perform(post("/api/login").contentType("application/json").content(TestUsers.body("tester", "wrong")))
                    .andExpect(status().isUnauthorized());
        }
        TestUsers.signIn(mvc, "tester");
    }

    @Test
    void aHugeRequestIsNotRead() throws Exception {
        String padded = TestUsers.body("s1", TestUsers.PASSWORD).replace(",", "," + " ".repeat(200_000));
        mvc.perform(post("/api/login").contentType("application/json").content(padded)).andExpect(status().is(422));
        mvc.perform(multipart("/api/login").file("file", new byte[10])).andExpect(status().isUnsupportedMediaType());
        assertThat(context.getBeansOfType(FormContentFilter.class)).isEmpty(); // it reads a whole PATCH form before sign-in
    }

    @Test
    void valuesTheDatabaseCannotStoreAreAWrongInput() throws Exception {
        String token = "Bearer " + TestUsers.signIn(mvc, "s1");
        mvc.perform(get("/api/flags").param("rule_id", "\u0000").header("Authorization", token))
                .andExpect(status().is(422)).andExpect(jsonPath("$.code").value("INVALID"));
        mvc.perform(get("/api/flags").param("from", "+9999999-01-01").header("Authorization", token)).andExpect(status().is(422));
    }
}
