package org.egov.fieldwatch.agent;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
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

/** One question to the model for each call. Nothing is kept, and the log holds no data: only what was asked for, by whom and how long it took. */
@RestController
class AgentController {
    private static final Logger log = LoggerFactory.getLogger(AgentController.class);

    private final ChatModel model;
    private final ObjectMapper json;
    private final String flags = instructions("flags");
    private final String day = instructions("day");
    private final String rules = instructions("rules");

    AgentController(ChatModel model, ObjectMapper json) throws IOException {
        this.model = model;
        this.json = json;
    }

    @GetMapping("/health")
    Map<String, String> health() {
        return Map.of("status", "ready", "contract", "1.0");
    }

    @PostMapping("/fieldwatch-agent/flag/v1/_prioritize")
    Contract.Assessments assess(@RequestAttribute(TokenFilter.TENANT) String tenant, @Valid @RequestBody Contract.FlagRequest request) {
        Contract.Assessments answer = ask(tenant, Contract.Assessments.class, flags, request, Contract.Assessments::assessments);
        Set<String> answered = answer.assessments().stream().filter(Objects::nonNull).map(Contract.Assessment::ref).collect(Collectors.toSet());
        long missing = request.flags().stream().filter(f -> !answered.contains(f.ref())).count();
        // One forgotten flag keeps its usual place. An answer that leaves out most of them is no answer, and the engine asks again.
        if (missing * 2 > request.flags().size()) throw AgentException.badAnswer("The model left out " + missing + " of " + request.flags().size() + " flags", null);
        return answer;
    }

    @PostMapping("/fieldwatch-agent/advice/v1/_create")
    Contract.DayAdvice advise(@RequestAttribute(TokenFilter.TENANT) String tenant, @Valid @RequestBody Contract.DayRequest request) {
        return ask(tenant, Contract.DayAdvice.class, day, request, Contract.DayAdvice::advice);
    }

    @PostMapping("/fieldwatch-agent/rule/v1/_suggest")
    Contract.RuleChoices choose(@RequestAttribute(TokenFilter.TENANT) String tenant, @Valid @RequestBody Contract.RuleRequest request) {
        return ask(tenant, Contract.RuleChoices.class, rules, request, Contract.RuleChoices::rules);
    }

    private <T> T ask(String tenant, Class<T> format, String instructions, Object request, Function<T, Object> list) {
        long start = System.nanoTime();
        T answer = model.ask(format, instructions, write(request));
        if (list.apply(answer) == null) throw AgentException.badAnswer("The model's answer was empty", null);
        log.info("{} for {} in {} ms", format.getSimpleName(), tenant, (System.nanoTime() - start) / 1_000_000);
        return answer;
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
        ResponseEntity.BodyBuilder answer = ResponseEntity.status(e.status());
        return answer.body(new Contract.ErrorBody(e.code(), e.getMessage()));
    }

    /** Says nothing about the value, because that could be data. */
    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentNotValidException.class})
    ResponseEntity<Contract.ErrorBody> notTheContract(Exception e) {
        log.warn("A request did not match the contract: {}", e.getClass().getSimpleName());
        return ResponseEntity.badRequest().body(new Contract.ErrorBody("BAD_REQUEST", "The request does not match the contract"));
    }
}
