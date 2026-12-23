package org.egov.hcm.report.adapter.airflow;

import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import java.net.http.HttpClient;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;
import org.egov.hcm.report.adapter.Retries;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.WorkflowPort;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;

@Component
@EnableConfigurationProperties(AirflowWorkflow.Settings.class)
public class AirflowWorkflow implements WorkflowPort {

    @Validated
    @ConfigurationProperties("report.workflow")
    public record Settings(@NotBlank String baseUrl, @NotBlank String username, @NotBlank String password,
                           @NotNull Duration tokenLifetime, @NotNull Duration connectTimeout, @NotNull Duration idleTimeout,
                           @Valid @NotNull Retry retry, @NotEmpty Map<@NotBlank String, @NotBlank String> dags) {

        public record Retry(@Min(value = 1, message = "report.workflow.retry.attempts must be at least 1") int attempts,
                            @NotNull Duration initialDelay,
                            @DecimalMin(value = "1.0", message = "report.workflow.retry.multiplier must be at least 1.0") double multiplier) {

            @AssertTrue(message = "report.workflow.retry.initial-delay must be a positive duration")
            public boolean isInitialDelayPositive() {
                return Retries.positive(initialDelay);
            }
        }

        @AssertTrue(message = "report.workflow.token-lifetime must be a positive duration")
        public boolean isTokenLifetimePositive() {
            return Retries.positive(tokenLifetime);
        }

        @AssertTrue(message = "report.workflow.connect-timeout must be a positive duration")
        public boolean isConnectTimeoutPositive() {
            return Retries.positive(connectTimeout);
        }

        @AssertTrue(message = "report.workflow.idle-timeout must be a positive duration")
        public boolean isIdleTimeoutPositive() {
            return Retries.positive(idleTimeout);
        }

        @Override
        public String toString() {
            return "Settings[baseUrl=" + baseUrl + ", dags=" + dags.keySet() + "]";
        }
    }

    record Credentials(String username, String password) {

        @Override
        public String toString() {
            return "Credentials[username=" + username + "]";
        }
    }

    private record Cached(String value, Instant expiresAt) {
    }

    private record Reply(int status, Map<String, Object> body) {
    }

    private static final class TransientStatus extends RuntimeException {
    }

    private static final Pattern ID = Pattern.compile("[A-Za-z0-9._:-]{1,64}");
    private static final Pattern RUN_KEY = Pattern.compile("[A-Za-z0-9._:-]{1,128}");
    private static final ParameterizedTypeReference<Map<String, Object>> JSON = new ParameterizedTypeReference<>() {
    };

    // HttpURLConnection (the file store's factory) cannot send PATCH; the JDK client's read timeout bounds the wait for each response
    private final RestClient http;
    private final Settings settings;
    private final Retries.Runner retry;
    private Cached cached;

    public AirflowWorkflow(Settings settings) {
        this.settings = settings;
        this.retry = Retries.runner(settings.retry().attempts(), settings.retry().initialDelay(), settings.retry().multiplier(),
                AirflowWorkflow::transientFailure, AirflowWorkflow::unavailable);
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(settings.connectTimeout()).build());
        factory.setReadTimeout(settings.idleTimeout());
        this.http = RestClient.builder().baseUrl(settings.baseUrl()).requestFactory(factory).build();
    }

    @Override
    public String trigger(String workflow, String runKey, Map<String, String> conf) {
        String dag = dag(workflow);
        runId(runKey);
        conf.forEach((k, v) -> {
            if (k == null || v == null || !ID.matcher(k).matches() || !ID.matcher(v).matches()) {
                throw new IllegalArgumentException("conf holds ids only");
            }
        });
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("dag_run_id", runKey);
        body.put("logical_date", null);
        body.put("conf", conf);
        retry.run(() -> call(HttpMethod.POST, "/api/v2/dags/{dag}/dagRuns", body, new Object[] {dag}, 409));
        return runKey;
    }

    @Override
    public State state(String workflow, String workflowRunId) {
        String dag = dag(workflow);
        runId(workflowRunId);
        Reply reply = retry.run(() -> call(HttpMethod.GET, "/api/v2/dags/{dag}/dagRuns/{run}", null, new Object[] {dag, workflowRunId}, 404));
        return reply.status() == 404 ? State.UNKNOWN : map(reply.body());
    }

    @Override
    public void cancel(String workflow, String workflowRunId) {
        String dag = dag(workflow);
        runId(workflowRunId);
        State current = state(workflow, workflowRunId);
        if (current != State.QUEUED && current != State.RUNNING) {
            return;
        }
        retry.run(() -> call(HttpMethod.PATCH, "/api/v2/dags/{dag}/dagRuns/{run}", Map.of("state", "failed"), new Object[] {dag, workflowRunId}, 404));
    }

    private static void runId(String value) {
        if (value == null || !RUN_KEY.matcher(value).matches()) {
            throw new IllegalArgumentException("A workflow run id must be a short id");
        }
    }

    private String dag(String workflow) {
        String dag = settings.dags().get(workflow);
        if (dag == null) {
            throw new IllegalStateException("No DAG is configured for workflow " + workflow);
        }
        return dag;
    }

    private static State map(Map<String, Object> body) {
        Object state = body == null ? null : body.get("state");
        return switch (state == null ? "" : state.toString()) {
            case "queued" -> State.QUEUED;
            case "running" -> State.RUNNING;
            case "success" -> State.SUCCEEDED;
            case "failed" -> State.FAILED;
            default -> State.UNKNOWN;
        };
    }

    private Reply call(HttpMethod method, String uri, Object body, Object[] vars, int accepted) {
        String used = token();
        Reply reply = send(method, uri, body, vars, used);
        if (reply.status() == 401) {
            reply = send(method, uri, body, vars, refresh(used));
        }
        int status = reply.status();
        if (status / 100 == 2 || status == accepted) {
            return reply;
        }
        throw failure(status);
    }

    private Reply send(HttpMethod method, String uri, Object body, Object[] vars, String token) {
        RestClient.RequestBodySpec request = http.method(method).uri(uri, vars).header("Authorization", "Bearer " + token);
        if (body != null) {
            request.contentType(MediaType.APPLICATION_JSON).body(body);
        }
        return request.exchange((req, res) -> new Reply(res.getStatusCode().value(), res.getStatusCode().is2xxSuccessful() && method != HttpMethod.PATCH ? res.bodyTo(JSON) : null));
    }

    private synchronized String token() {
        if (cached == null || !Instant.now().isBefore(cached.expiresAt())) {
            cached = fetch();
        }
        return cached.value();
    }

    private synchronized String refresh(String stale) {
        if (cached == null || cached.value().equals(stale)) {
            cached = fetch();
        }
        return cached.value();
    }

    private Cached fetch() {
        Instant start = Instant.now();
        Reply reply = http.post().uri("/auth/token").contentType(MediaType.APPLICATION_JSON)
                .body(new Credentials(settings.username(), settings.password()))
                .exchange((req, res) -> new Reply(res.getStatusCode().value(), res.getStatusCode().is2xxSuccessful() ? res.bodyTo(JSON) : null));
        if (reply.status() / 100 != 2) {
            throw failure(reply.status());
        }
        Object token = reply.body() == null ? null : reply.body().get("access_token");
        if (token == null || token.toString().isBlank()) {
            throw unavailable();
        }
        return new Cached(token.toString(), start.plus(settings.tokenLifetime()));
    }

    private static RuntimeException failure(int status) {
        if (status >= 500 || status == 429 || status == 408) {
            return new TransientStatus();
        }
        return unavailable();
    }

    private static ReportException unavailable() {
        return new ReportException(ErrorCode.WORKFLOW_UNAVAILABLE, "Workflow engine unavailable", "The workflow engine did not accept the request", Map.of());
    }

    private static boolean transientFailure(Throwable t) {
        return t instanceof TransientStatus || t instanceof ResourceAccessException;
    }
}
