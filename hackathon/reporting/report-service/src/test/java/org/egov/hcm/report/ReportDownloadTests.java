package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.startsWith;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.SequenceInputStream;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.core.config.RoleAccess.HistoryVisibility;
import org.egov.hcm.report.core.run.DownloadLinks;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.FileStorePort;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.NewRun;
import org.egov.hcm.report.store.RunRepository.StoredFile;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Import(TestContainersConfig.class)
class ReportDownloadTests {

    static final UUID USER = UUID.fromString("00000000-0000-4000-8000-000000000000");
    static final RoleAccess ROLE = new RoleAccess("ROLE_A", "DISTRICT", List.of("*"), false, HistoryVisibility.SCOPE, List.of(), null);
    static final List<StoredFile> FILES = List.of(
            new StoredFile(1, "report_part1.csv", "text/csv", 1L, null, 0.5, "ref-1"),
            new StoredFile(2, "r\"é\r\n2.csv", "text/csv", 1L, null, null, "ref-2"));

    @Autowired
    MockMvc mvc;

    @Autowired
    JsonMapper json;

    @Autowired
    RunRepository runs;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    DownloadLinks links;

    @MockitoBean
    ScopeResolver resolver;

    @MockitoBean
    FileStorePort files;

    @MockitoBean
    UserDirectoryPort directory;

    final String tenant = "t" + UUID.randomUUID().toString().replace("-", "");
    final ResolvedScope scope = scope("BND_A");

    @BeforeEach
    void inScope() {
        when(resolver.resolve(any(), eq("CTX-A"))).thenReturn(scope);
        when(directory.roles(tenant, USER.toString())).thenReturn(List.of("ROLE_A"));
    }

    ResolvedScope scope(String code) {
        return TestScopes.of(tenant, "CTX-A", ROLE, null, 3, code);
    }

    UUID run(UUID owner, boolean completed) {
        UUID id = runs.insertOrGetExisting(new NewRun(tenant, "CTX-A", scope.scopeKey(), owner, "ROLE_A", null, null,
                json.readTree("{}"), "USER", null, null, "CSV", null, null, false, false, null, null,
                UUID.randomUUID().toString(), "h", Instant.now())).run().id();
        if (completed) {
            UUID attempt = runs.claim(id, tenant, null, Instant.now(), 60).orElseThrow();
            runs.complete(id, tenant, attempt, FILES, 2, null, Instant.now());
        }
        return id;
    }

    ResultActions download(UUID id, Integer part) throws Exception {
        Map<String, Object> body = new HashMap<>(Map.of("tenantId", tenant, "id", id, "RequestInfo", Map.of("apiId", "test-ui",
                "ver", "1.0", "msgId", "msg-1", "userInfo", Map.of("uuid", USER, "tenantId", tenant, "roles", List.of()))));
        if (part != null) {
            body.put("part", part);
        }
        return mvc.perform(post("/report-service/v1/reports/_download").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(body)));
    }

    String path(UUID id, int part) throws Exception {
        return json.readTree(download(id, part).andExpect(status().isOk()).andReturn().getResponse().getContentAsString())
                .at("/files/0/downloadPath").asString();
    }

    void missing(ResultActions answer) throws Exception {
        answer.andExpect(status().isNotFound()).andExpect(jsonPath("$.Errors[0].code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.Errors[0].description").value("The object does not exist or you may not see it."));
    }

    List<String> audited(UUID id) {
        return jdbc.sql("SELECT action FROM audit_event WHERE object_id = :id").param("id", id.toString())
                .query(String.class).list();
    }

    @Test
    void everyPartGetsALinkAndTheCallIsAudited() throws Exception {
        UUID id = run(USER, true);
        download(id, null).andExpect(status().isOk())
                .andExpect(jsonPath("$.runId").value(id.toString()))
                .andExpect(jsonPath("$.files", hasSize(2)))
                .andExpect(jsonPath("$.files[0].fileName").value("report_part1.csv"))
                .andExpect(jsonPath("$.files[0].sizeMb").value(0.5))
                .andExpect(jsonPath("$.files[0].downloadPath", startsWith("/report-service/v1/files/")))
                .andExpect(content().string(org.hamcrest.Matchers.not(containsString("ref-1"))));
        assertThat(audited(id)).containsExactly("REPORT_DOWNLOADED");
        assertThat(path(id, 1)).hasSizeLessThanOrEqualTo(256);
        verifyNoInteractions(files);
    }

    @Test
    void aLinkStreamsItsPartWithSafeHeaders() throws Exception {
        when(files.open(tenant, "ref-2")).thenReturn(new ByteArrayInputStream("a,b\n".getBytes()));
        String disposition = mvc.perform(get(path(run(USER, true), 2))).andExpect(status().isOk())
                .andExpect(content().string("a,b\n"))
                .andExpect(header().string("Content-Type", startsWith("text/csv")))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andReturn().getResponse().getHeader("Content-Disposition");
        assertThat(disposition).startsWith("attachment;").doesNotContain("\r", "\n", "é");
    }

    @Test
    void aTeamMemberWithTheSameScopeMayDownloadButNotAnUnknownRunOrPart() throws Exception {
        UUID id = run(UUID.randomUUID(), true);
        download(id, 1).andExpect(status().isOk()).andExpect(jsonPath("$.files", hasSize(1)));
        missing(download(id, 3));
        missing(download(UUID.randomUUID(), null));
    }

    @Test
    void aRunThatIsNotCompletedIsNotReady() throws Exception {
        download(run(USER, false), null).andExpect(status().isConflict())
                .andExpect(jsonPath("$.Errors[0].code").value("RUN_NOT_READY"))
                .andExpect(jsonPath("$.Errors[0].params.status").value("QUEUED"));
    }

    @Test
    void lostAccessStopsTheOwnerAndTheLink() throws Exception {
        UUID id = run(USER, true);
        String path = path(id, 1);
        when(resolver.resolve(any(), eq("CTX-A"))).thenReturn(scope("BND_B"));
        download(id, null).andExpect(status().isForbidden()).andExpect(jsonPath("$.Errors[0].code").value("OUT_OF_SCOPE"));
        missing(mvc.perform(get(path)));
        missing(download(run(UUID.randomUUID(), true), null));
        when(resolver.resolve(any(), eq("CTX-A"))).thenThrow(
                new ReportException(ErrorCode.SCOPE_DENIED, "You have no reporting access.", "None.", Map.of()));
        missing(download(id, null));
        missing(mvc.perform(get(path)));
        assertThat(audited(id)).containsExactlyInAnyOrder("REPORT_DOWNLOADED", "SCOPE_REFUSED", "SCOPE_REFUSED");
        verifyNoInteractions(files);
    }

    @Test
    void aRoleTakenAwayAfterTheLinkWasMadeStopsTheLink() throws Exception {
        String path = path(run(USER, true), 1);
        when(directory.roles(tenant, USER.toString())).thenReturn(List.of("ROLE_LEFT"));
        when(resolver.resolve(new Identity(USER.toString(), tenant, List.of("ROLE_LEFT")), "CTX-A")).thenThrow(
                new ReportException(ErrorCode.SCOPE_DENIED, "You have no reporting access.", "None.", Map.of()));
        missing(mvc.perform(get(path)));
        verifyNoInteractions(files);
    }

    @Test
    void anExpiredOrChangedLinkDoesNotExist() throws Exception {
        UUID id = run(USER, true);
        missing(mvc.perform(get("/report-service/v1/files/" + links.sign(new DownloadLinks.Target(tenant, id, 1, USER,
                Instant.now().minusSeconds(1))))));
        String path = path(id, 1);
        int at = path.length() - 10;
        missing(mvc.perform(get(path.substring(0, at) + (path.charAt(at) == 'A' ? 'B' : 'A') + path.substring(at + 1))));
        missing(mvc.perform(get("/report-service/v1/files/dl-unknown")));
        verifyNoInteractions(files);
    }

    @Test
    void aFileTheStoreNoLongerHasIsExpired() throws Exception {
        when(files.open(tenant, "ref-1")).thenThrow(
                new ReportException(ErrorCode.NOT_FOUND, "File not found", "The stored file does not exist", Map.of()));
        mvc.perform(get(path(run(USER, true), 1))).andExpect(status().isGone())
                .andExpect(jsonPath("$.Errors[0].code").value("FILE_EXPIRED"));
    }

    @Test
    void aFileCutHalfwayBreaksTheResponseInsteadOfEndingIt() throws Exception {
        when(files.open(tenant, "ref-1")).thenReturn(new SequenceInputStream(new ByteArrayInputStream(new byte[100_000]),
                new InputStream() {
                    @Override
                    public int read() throws IOException {
                        throw new IOException("store gone");
                    }
                }));
        String path = path(run(USER, true), 1);
        assertThatThrownBy(() -> mvc.perform(get(path))).isInstanceOf(IOException.class).hasMessage("store gone");
    }
}
