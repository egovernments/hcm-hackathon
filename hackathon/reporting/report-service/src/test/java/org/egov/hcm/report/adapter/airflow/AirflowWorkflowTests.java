package org.egov.hcm.report.adapter.airflow;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.equalToJson;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.patch;
import static com.github.tomakehurst.wiremock.client.WireMock.patchRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.core.WireMockConfiguration;
import com.github.tomakehurst.wiremock.stubbing.Scenario;
import java.time.Duration;
import java.util.Map;
import java.util.stream.Stream;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.WorkflowPort.State;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class AirflowWorkflowTests {

    static final String RUNS = "/api/v2/dags/dag-generate/dagRuns";
    static WireMockServer server;

    @BeforeAll
    static void start() {
        server = new WireMockServer(WireMockConfiguration.options().dynamicPort().bindAddress("127.0.0.1"));
        server.start();
    }

    @AfterAll
    static void stop() {
        server.stop();
    }

    @BeforeEach
    void reset() {
        server.resetAll();
        server.stubFor(post(urlPathEqualTo("/auth/token")).willReturn(aResponse().withStatus(201).withHeader("Content-Type", "application/json").withBody("{\"access_token\":\"tok-1\"}")));
    }

    static AirflowWorkflow workflow(int attempts, Duration tokenLifetime) {
        var retry = new AirflowWorkflow.Settings.Retry(attempts, Duration.ofMillis(20), 2.0);
        var settings = new AirflowWorkflow.Settings(server.baseUrl(), "svc-user", "svc-secret", tokenLifetime, Duration.ofSeconds(2), Duration.ofSeconds(1), retry,
                Map.of("report-generate", "dag-generate"));
        return new AirflowWorkflow(settings);
    }

    static AirflowWorkflow workflow() {
        return workflow(3, Duration.ofHours(1));
    }

    static void stubRun(String id, String state) {
        server.stubFor(get(urlPathEqualTo(RUNS + "/" + id)).willReturn(aResponse().withHeader("Content-Type", "application/json").withBody("{\"dag_run_id\":\"" + id + "\",\"state\":\"" + state + "\"}")));
    }

    @Test
    void triggerSendsTheRunKeyAndTheConfWithABearerToken() {
        server.stubFor(post(urlPathEqualTo(RUNS)).willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json").withBody("{\"dag_run_id\":\"run-1\",\"state\":\"queued\"}")));

        String id = workflow().trigger("report-generate", "run-1", Map.of("runId", "run-1", "tenantId", "tenant.a"));

        assertThat(id).isEqualTo("run-1");
        server.verify(1, postRequestedFor(urlPathEqualTo(RUNS)).withHeader("Authorization", equalTo("Bearer tok-1"))
                .withRequestBody(equalToJson("{\"dag_run_id\":\"run-1\",\"logical_date\":null,\"conf\":{\"runId\":\"run-1\",\"tenantId\":\"tenant.a\"}}")));
        server.verify(1, postRequestedFor(urlPathEqualTo("/auth/token")).withRequestBody(equalToJson("{\"username\":\"svc-user\",\"password\":\"svc-secret\"}")));
    }

    @Test
    void anExistingRunAnswers409AndIsSuccessWithTheSameId() {
        server.stubFor(post(urlPathEqualTo(RUNS)).willReturn(aResponse().withStatus(409)));

        assertThat(workflow().trigger("report-generate", "run-1", Map.of("runId", "run-1"))).isEqualTo("run-1");
        server.verify(1, postRequestedFor(urlPathEqualTo(RUNS)));
    }

    @Test
    void theTokenIsFetchedOnceAndReused() {
        server.stubFor(post(urlPathEqualTo(RUNS)).willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json").withBody("{}")));
        stubRun("run-1", "running");
        AirflowWorkflow workflow = workflow();

        workflow.trigger("report-generate", "run-1", Map.of());
        workflow.state("report-generate", "run-1");
        workflow.state("report-generate", "run-1");

        server.verify(1, postRequestedFor(urlPathEqualTo("/auth/token")));
    }

    @Test
    void anExpiredTokenIsFetchedAgain() throws Exception {
        stubRun("run-1", "running");
        AirflowWorkflow workflow = workflow(3, Duration.ofMillis(50));

        workflow.state("report-generate", "run-1");
        Thread.sleep(120);
        workflow.state("report-generate", "run-1");

        server.verify(2, postRequestedFor(urlPathEqualTo("/auth/token")));
    }

    @Test
    void a401RefreshesTheTokenExactlyOnceAndRepeatsTheCall() {
        server.stubFor(post(urlPathEqualTo("/auth/token")).inScenario("t").whenScenarioStateIs(Scenario.STARTED)
                .willReturn(aResponse().withStatus(201).withHeader("Content-Type", "application/json").withBody("{\"access_token\":\"old\"}")).willSetStateTo("second"));
        server.stubFor(post(urlPathEqualTo("/auth/token")).inScenario("t").whenScenarioStateIs("second")
                .willReturn(aResponse().withStatus(201).withHeader("Content-Type", "application/json").withBody("{\"access_token\":\"new\"}")));
        server.stubFor(get(urlPathEqualTo(RUNS + "/run-1")).withHeader("Authorization", equalTo("Bearer old")).willReturn(aResponse().withStatus(401)));
        server.stubFor(get(urlPathEqualTo(RUNS + "/run-1")).withHeader("Authorization", equalTo("Bearer new"))
                .willReturn(aResponse().withHeader("Content-Type", "application/json").withBody("{\"state\":\"success\"}")));

        assertThat(workflow().state("report-generate", "run-1")).isEqualTo(State.SUCCEEDED);
        server.verify(2, postRequestedFor(urlPathEqualTo("/auth/token")));
        server.verify(2, getRequestedFor(urlPathEqualTo(RUNS + "/run-1")));
    }

    @Test
    void a401AfterTheRefreshFailsWithoutRetryStorm() {
        server.stubFor(get(urlPathEqualTo(RUNS + "/run-1")).willReturn(aResponse().withStatus(401)));

        assertThatThrownBy(() -> workflow().state("report-generate", "run-1")).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.WORKFLOW_UNAVAILABLE);
        server.verify(2, getRequestedFor(urlPathEqualTo(RUNS + "/run-1")));
        server.verify(2, postRequestedFor(urlPathEqualTo("/auth/token")));
    }

    static Stream<Arguments> states() {
        return Stream.of(Arguments.of("queued", State.QUEUED), Arguments.of("running", State.RUNNING), Arguments.of("success", State.SUCCEEDED),
                Arguments.of("failed", State.FAILED), Arguments.of("something-new", State.UNKNOWN));
    }

    @ParameterizedTest
    @MethodSource("states")
    void stateMapsEveryAirflowState(String airflow, State expected) {
        stubRun("run-1", airflow);

        assertThat(workflow().state("report-generate", "run-1")).isEqualTo(expected);
    }

    @Test
    void aMissingRunIsUnknownNotAnError() {
        server.stubFor(get(urlPathEqualTo(RUNS + "/gone")).willReturn(aResponse().withStatus(404)));

        assertThat(workflow().state("report-generate", "gone")).isEqualTo(State.UNKNOWN);
        server.verify(1, getRequestedFor(urlPathEqualTo(RUNS + "/gone")));
    }

    @ParameterizedTest
    @ValueSource(strings = {"queued", "running"})
    void cancelMarksAnActiveRunFailed(String state) {
        stubRun("run-1", state);
        server.stubFor(patch(urlPathEqualTo(RUNS + "/run-1")).willReturn(aResponse().withHeader("Content-Type", "application/json").withBody("{\"state\":\"failed\"}")));

        workflow().cancel("report-generate", "run-1");

        server.verify(1, patchRequestedFor(urlPathEqualTo(RUNS + "/run-1")).withRequestBody(equalToJson("{\"state\":\"failed\"}")).withHeader("Authorization", equalTo("Bearer tok-1")));
    }

    @ParameterizedTest
    @ValueSource(strings = {"success", "failed"})
    void cancelOfAFinishedRunDoesNothing(String state) {
        stubRun("run-1", state);

        workflow().cancel("report-generate", "run-1");

        server.verify(0, patchRequestedFor(urlPathEqualTo(RUNS + "/run-1")));
    }

    @Test
    void cancelOfAMissingRunIsQuiet() {
        server.stubFor(get(urlPathEqualTo(RUNS + "/gone")).willReturn(aResponse().withStatus(404)));

        workflow().cancel("report-generate", "gone");

        server.verify(0, patchRequestedFor(urlPathEqualTo(RUNS + "/gone")));
    }

    @Test
    void cancelOfARunThatVanishedBetweenTheReadAndTheWriteIsQuiet() {
        stubRun("run-1", "running");
        server.stubFor(patch(urlPathEqualTo(RUNS + "/run-1")).willReturn(aResponse().withStatus(404)));

        workflow().cancel("report-generate", "run-1");
    }

    @Test
    void serverErrorIsRetriedTheConfiguredTimesThenFails() {
        server.stubFor(post(urlPathEqualTo(RUNS)).willReturn(aResponse().withStatus(503)));

        assertThatThrownBy(() -> workflow(3, Duration.ofHours(1)).trigger("report-generate", "run-1", Map.of()))
                .isInstanceOf(ReportException.class).extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.WORKFLOW_UNAVAILABLE);
        server.verify(3, postRequestedFor(urlPathEqualTo(RUNS)));
        server.verify(1, postRequestedFor(urlPathEqualTo("/auth/token")));
    }

    @ParameterizedTest
    @ValueSource(ints = {408, 429, 500})
    void transientStatusesAreRetried(int status) {
        server.stubFor(get(urlPathEqualTo(RUNS + "/run-1")).willReturn(aResponse().withStatus(status)));

        assertThatThrownBy(() -> workflow(2, Duration.ofHours(1)).state("report-generate", "run-1")).isInstanceOf(ReportException.class);
        server.verify(2, getRequestedFor(urlPathEqualTo(RUNS + "/run-1")));
    }

    @ParameterizedTest
    @ValueSource(ints = {400, 403, 404, 422})
    void clientErrorsOnTriggerAreNotRetried(int status) {
        server.stubFor(post(urlPathEqualTo(RUNS)).willReturn(aResponse().withStatus(status)));

        assertThatThrownBy(() -> workflow().trigger("report-generate", "run-1", Map.of())).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.WORKFLOW_UNAVAILABLE);
        server.verify(1, postRequestedFor(urlPathEqualTo(RUNS)));
    }

    @Test
    void aRefusedTokenRequestFailsWithoutRetry() {
        server.stubFor(post(urlPathEqualTo("/auth/token")).willReturn(aResponse().withStatus(401)));

        assertThatThrownBy(() -> workflow().state("report-generate", "run-1")).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.WORKFLOW_UNAVAILABLE);
        server.verify(1, postRequestedFor(urlPathEqualTo("/auth/token")));
    }

    @Test
    void aTokenServerErrorIsRetried() {
        server.stubFor(post(urlPathEqualTo("/auth/token")).willReturn(aResponse().withStatus(500)));

        assertThatThrownBy(() -> workflow().state("report-generate", "run-1")).isInstanceOf(ReportException.class);
        server.verify(3, postRequestedFor(urlPathEqualTo("/auth/token")));
    }

    @Test
    void aStalledServerFailsAfterTheIdleTimeoutAndIsRetried() {
        server.stubFor(get(urlPathEqualTo(RUNS + "/run-1")).willReturn(aResponse().withFixedDelay(2500)));

        assertThatThrownBy(() -> workflow(2, Duration.ofHours(1)).state("report-generate", "run-1")).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.WORKFLOW_UNAVAILABLE);
        server.verify(2, getRequestedFor(urlPathEqualTo(RUNS + "/run-1")));
    }

    @Test
    void aConnectionFailureIsRetriedThenFails() {
        var retry = new AirflowWorkflow.Settings.Retry(2, Duration.ofMillis(20), 2.0);
        var down = new AirflowWorkflow(new AirflowWorkflow.Settings("http://127.0.0.1:9", "u", "p", Duration.ofHours(1), Duration.ofSeconds(1), Duration.ofSeconds(1), retry, Map.of("report-generate", "d")));

        assertThatThrownBy(() -> down.state("report-generate", "run-1")).isInstanceOf(ReportException.class)
                .extracting(e -> ((ReportException) e).code()).isEqualTo(ErrorCode.WORKFLOW_UNAVAILABLE);
    }

    @Test
    void anUnmappedWorkflowFailsWithoutAnyCall() {
        AirflowWorkflow workflow = workflow();

        assertThatThrownBy(() -> workflow.trigger("nope", "run-1", Map.of())).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> workflow.state("nope", "run-1")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> workflow.cancel("nope", "run-1")).isInstanceOf(IllegalStateException.class);
        assertThat(server.getAllServeEvents()).isEmpty();
    }

    static Stream<Map<String, String>> badConf() {
        return Stream.of(Map.of("name", "A Person"), Map.of("tenantId", "x".repeat(65)), Map.of("tenantId", ""), Map.of("tenantId", "a/b"), Map.of("bad key", "v"),
                Map.of("tenantId", "{\"a\":1}"));
    }

    @ParameterizedTest
    @MethodSource("badConf")
    void aConfValueThatIsNotAnIdIsRefusedBeforeAnyCall(Map<String, String> conf) {
        assertThatThrownBy(() -> workflow().trigger("report-generate", "run-1", conf)).isInstanceOf(IllegalArgumentException.class);
        assertThat(server.getAllServeEvents()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "a b", "../x", "a/b", "a?b", "a%2Fb"})
    void aRunIdThatIsNotAnIdIsRefusedByEveryOperationBeforeAnyCall(String id) {
        AirflowWorkflow workflow = workflow();

        assertThatThrownBy(() -> workflow.trigger("report-generate", id, Map.of())).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> workflow.state("report-generate", id)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> workflow.cancel("report-generate", id)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> workflow.state("report-generate", null)).isInstanceOf(IllegalArgumentException.class);
        assertThat(server.getAllServeEvents()).isEmpty();
    }

    @Test
    void theTokenRequestBodyNeverPrintsThePassword() {
        assertThat(new AirflowWorkflow.Credentials("svc-user", "svc-secret").toString()).doesNotContain("svc-secret");
    }

    @Test
    void neitherTheTokenNorThePasswordAppearsInAnError() {
        server.stubFor(get(urlPathEqualTo(RUNS + "/run-1")).willReturn(aResponse().withStatus(403).withBody("tok-1 svc-secret")));

        assertThatThrownBy(() -> workflow().state("report-generate", "run-1")).isInstanceOf(ReportException.class)
                .satisfies(e -> assertThat(((ReportException) e).getMessage() + ((ReportException) e).description()).doesNotContain("tok-1", "svc-secret"));
        assertThat(workflow().toString()).doesNotContain("svc-secret");
    }

    static final String[] VALID = {"report.workflow.base-url=http://unused.invalid", "report.workflow.username=u", "report.workflow.password=p",
            "report.workflow.token-lifetime=1h", "report.workflow.connect-timeout=1s", "report.workflow.idle-timeout=1s", "report.workflow.retry.attempts=3",
            "report.workflow.retry.initial-delay=1s", "report.workflow.retry.multiplier=2", "report.workflow.dags.report-generate=d"};

    ApplicationContextRunner runner() {
        return new ApplicationContextRunner().withUserConfiguration(AirflowWorkflow.class);
    }

    @Test
    void validSettingsStart() {
        runner().withPropertyValues(VALID).run(ctx -> assertThat(ctx).hasNotFailed());
    }

    static Stream<Arguments> bad() {
        return Stream.of(Arguments.of("report.workflow.base-url=", "baseUrl"), Arguments.of("report.workflow.username=", "username"),
                Arguments.of("report.workflow.password=", "password"), Arguments.of("report.workflow.token-lifetime=0s", "report.workflow.token-lifetime"),
                Arguments.of("report.workflow.token-lifetime=", "tokenLifetime"), Arguments.of("report.workflow.connect-timeout=0s", "report.workflow.connect-timeout"),
                Arguments.of("report.workflow.idle-timeout=-1s", "report.workflow.idle-timeout"), Arguments.of("report.workflow.retry.attempts=0", "report.workflow.retry.attempts"),
                Arguments.of("report.workflow.retry.initial-delay=0s", "report.workflow.retry.initial-delay"),
                Arguments.of("report.workflow.retry.multiplier=0.5", "report.workflow.retry.multiplier"),
                Arguments.of("report.workflow.dags.report-generate=", "dags"));
    }

    @ParameterizedTest
    @MethodSource("bad")
    void aBadSettingStopsStartUpWithAClearMessage(String setting, String expected) {
        runner().withPropertyValues(VALID).withPropertyValues(setting).run(ctx -> {
            assertThat(ctx).hasFailed();
            assertThat(ctx.getStartupFailure()).hasStackTraceContaining(expected);
        });
    }

    @Test
    void noDagMappedStopsStartUp() {
        String[] without = Stream.of(VALID).filter(v -> !v.contains(".dags.")).toArray(String[]::new);
        runner().withPropertyValues(without).run(ctx -> {
            assertThat(ctx).hasFailed();
            assertThat(ctx.getStartupFailure()).hasStackTraceContaining("dags");
        });
    }
}
