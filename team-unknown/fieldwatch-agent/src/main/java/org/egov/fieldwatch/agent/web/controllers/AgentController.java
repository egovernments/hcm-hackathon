package org.egov.fieldwatch.agent.web.controllers;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.egov.fieldwatch.agent.config.AgentProperties;
import org.egov.fieldwatch.agent.guard.DataGuard;
import org.egov.fieldwatch.agent.model.AgentException;
import org.egov.fieldwatch.agent.model.ChatModel;
import org.egov.fieldwatch.agent.web.access.TokenFilter;
import org.egov.fieldwatch.agent.web.models.Contract;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * One question to the model for each call. Nothing is kept, and the log holds no data: only what was asked for, by whom and how long it took.
 * Every request passes the {@link DataGuard} before the model sees it, and every answer passes it before the engine gets it.
 */
@RestController
public class AgentController {
    /** Headers that tell the engine which model answered and how large the call was. They hold no data. */
    public static final String MODEL = "X-Agent-Model", INPUT_TOKENS = "X-Agent-Input-Tokens", OUTPUT_TOKENS = "X-Agent-Output-Tokens";
    private static final Logger log = LoggerFactory.getLogger(AgentController.class);

    private final ChatModel model;
    private final DataGuard guard;
    private final ObjectMapper json;
    private final AgentProperties properties;
    private final String flags = instructions("flags");
    private final String day = instructions("day");
    private final String rules = instructions("rules");
    private final String insights = instructions("insights");
    private final String question = instructions("question");
    private final String cases = instructions("cases");

    public AgentController(ChatModel model, DataGuard guard, ObjectMapper json, AgentProperties properties) throws IOException {
        this.model = model;
        this.guard = guard;
        this.json = json;
        this.properties = properties;
    }

    /** No token needed. Says whether a model is set up, never which key or address. */
    @GetMapping("/health")
    ResponseEntity<Map<String, Object>> health() {
        Map<String, Object> state = new LinkedHashMap<>();
        boolean ready = model.ready();
        state.put("status", ready ? "ready" : "not_ready");
        state.put("contract", "1.3");
        state.put("provider", properties.model().provider().name());
        return ResponseEntity.status(ready ? 200 : 503).body(state);
    }

    @PostMapping("/fieldwatch-agent/flag/v1/_prioritize")
    ResponseEntity<Contract.Assessments> assess(@RequestAttribute(TokenFilter.TENANT) String tenant, @Valid @RequestBody Contract.FlagRequest request) {
        ResponseEntity<Contract.Assessments> answer = ask(tenant, Contract.Assessments.class, flags, request, Contract.Assessments::assessments);
        Set<String> answered = Objects.requireNonNull(answer.getBody()).assessments().stream().filter(Objects::nonNull).map(Contract.Assessment::ref)
                .collect(Collectors.toSet());
        mostAnswered(request.flags().stream().map(Contract.MaskedFlag::ref).toList(), answered);
        return answer;
    }

    /** What may be behind each case, and what to ask first. The engine made the cases, and only a supervisor decides about them. */
    @PostMapping("/fieldwatch-agent/case/v1/_explain")
    ResponseEntity<Contract.CaseHints> explain(@RequestAttribute(TokenFilter.TENANT) String tenant, @Valid @RequestBody Contract.CaseRequest request) {
        ResponseEntity<Contract.CaseHints> answer = ask(tenant, Contract.CaseHints.class, cases, request, Contract.CaseHints::cases);
        mostAnswered(request.cases().stream().map(Contract.MaskedCase::ref).toList(),
                Objects.requireNonNull(answer.getBody()).cases().stream().map(Contract.CaseHint::ref).collect(Collectors.toSet()));
        return answer;
    }

    /** The engine has its own words for one that was forgotten. An answer that leaves out most of them is no answer, and the engine asks again. */
    private static void mostAnswered(List<String> asked, Set<String> answered) {
        long missing = asked.stream().filter(ref -> !answered.contains(ref)).count();
        if (missing * 2 > asked.size()) throw AgentException.badAnswer("The model left out " + missing + " of " + asked.size(), null);
    }

    @PostMapping("/fieldwatch-agent/advice/v1/_create")
    ResponseEntity<Contract.DayAdvice> advise(@RequestAttribute(TokenFilter.TENANT) String tenant, @Valid @RequestBody Contract.DayRequest request) {
        return ask(tenant, Contract.DayAdvice.class, day, request, Contract.DayAdvice::advice);
    }

    @PostMapping("/fieldwatch-agent/rule/v1/_suggest")
    ResponseEntity<Contract.RuleChoices> choose(@RequestAttribute(TokenFilter.TENANT) String tenant, @Valid @RequestBody Contract.RuleRequest request) {
        return ask(tenant, Contract.RuleChoices.class, rules, request, Contract.RuleChoices::rules);
    }

    @PostMapping("/fieldwatch-agent/insight/v1/_create")
    ResponseEntity<Contract.Insights> insights(@RequestAttribute(TokenFilter.TENANT) String tenant, @Valid @RequestBody Contract.InsightRequest request) {
        return ask(tenant, Contract.Insights.class, insights, request, Contract.Insights::insights);
    }

    /** Chooses the lookup for a supervisor's question. The answer to the question itself is the engine's, and never comes here. */
    @PostMapping("/fieldwatch-agent/question/v1/_interpret")
    ResponseEntity<Contract.Lookup> interpret(@RequestAttribute(TokenFilter.TENANT) String tenant, @Valid @RequestBody Contract.QuestionRequest request) {
        return ask(tenant, Contract.Lookup.class, question, request, Contract.Lookup::show);
    }

    private <T> ResponseEntity<T> ask(String tenant, Class<T> format, String instructions, Object request, Function<T, Object> main) {
        guard.outgoing(request);
        long start = System.nanoTime();
        ChatModel.Answer<T> answer = model.ask(format, instructions, write(request));
        if (answer.value() == null || main.apply(answer.value()) == null) throw AgentException.badAnswer("The model's answer was empty", null);
        guard.answer(answer.value());
        log.info("{} for {} by {} in {} ms", format.getSimpleName(), tenant, answer.model(), (System.nanoTime() - start) / 1_000_000);
        return ResponseEntity.ok().header(MODEL, safe(answer.model())).header(INPUT_TOKENS, String.valueOf(answer.inputTokens()))
                .header(OUTPUT_TOKENS, String.valueOf(answer.outputTokens())).body(answer.value());
    }

    /** A model name in a header: letters, digits and a few signs only. */
    private static String safe(String name) {
        return name == null ? "" : name.replaceAll("[^A-Za-z0-9._:/-]", "").substring(0, Math.min(name.length(), 80));
    }

    private String write(Object request) {
        try {
            return json.writeValueAsString(request);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String instructions(String name) throws IOException {
        return new ClassPathResource("instructions/" + name + ".md").getContentAsString(StandardCharsets.UTF_8);
    }

    @ExceptionHandler
    ResponseEntity<Contract.ErrorBody> failed(AgentException e) {
        log.warn("No answer: {}", e.getMessage());
        return ResponseEntity.status(e.status()).body(Contract.ErrorBody.of(e.code(), e.getMessage()));
    }

    /** Says nothing about the value, because that could be data. */
    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentNotValidException.class})
    ResponseEntity<Contract.ErrorBody> notTheContract(Exception e) {
        log.warn("A request did not match the contract: {}", e.getClass().getSimpleName());
        return ResponseEntity.badRequest().body(Contract.ErrorBody.of("BAD_REQUEST", "The request does not match the contract"));
    }
}
