package org.egov.hcm.report.adapter.anthropic;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.JsonValue;
import com.anthropic.core.RequestOptions;
import com.anthropic.errors.AnthropicException;
import com.anthropic.errors.AnthropicServiceException;
import com.anthropic.models.messages.CacheControlEphemeral;
import com.anthropic.models.messages.Message;
import com.anthropic.models.messages.MessageCreateParams;
import com.anthropic.models.messages.OutputConfig;
import com.anthropic.models.messages.StopReason;
import com.anthropic.models.messages.TextBlockParam;
import com.anthropic.models.messages.Tool.InputSchema;
import com.anthropic.models.messages.ToolChoiceAuto;
import com.anthropic.models.messages.ToolUseBlock;
import jakarta.annotation.PreDestroy;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.egov.hcm.report.adapter.anthropic.LlmSettings.Profile;
import org.egov.hcm.report.port.LlmPort;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
@EnableConfigurationProperties(LlmSettings.class)
public class AnthropicLlm implements LlmPort {

    private static final Logger log = LoggerFactory.getLogger(AnthropicLlm.class);

    private final Map<Task, Profile> profiles;
    private final Map<Task, AnthropicClient> clients = new EnumMap<>(Task.class);
    private final JsonMapper json;

    public AnthropicLlm(LlmSettings settings, JsonMapper json) {
        this.profiles = settings.tasks();
        this.json = json;
        for (Task task : Task.values()) {
            if (!profiles.containsKey(task)) {
                throw new IllegalStateException("report.llm.tasks has no profile for " + task);
            }
        }
        if (settings.apiKey() != null && !settings.apiKey().isBlank()) {
            profiles.forEach((task, profile) -> {
                AnthropicOkHttpClient.Builder builder = AnthropicOkHttpClient.builder().apiKey(settings.apiKey()).maxRetries(profile.retries());
                if (settings.baseUrl() != null && !settings.baseUrl().isBlank()) {
                    builder.baseUrl(settings.baseUrl());
                }
                clients.put(task, builder.build());
            });
        }
    }

    @PreDestroy
    void close() {
        clients.values().forEach(AnthropicClient::close);
    }

    @Override
    public boolean available() {
        return !clients.isEmpty();
    }

    @Override
    public String model(Task task) {
        return profiles.get(task).model();
    }

    @Override
    public Reply ask(Task task, String system, String user, List<Tool> tools) {
        if (!available()) {
            throw new LlmException("NOT_CONFIGURED");
        }
        Profile profile = profiles.get(task);
        LlmException failed = null;
        List<Attempt> attempts = new ArrayList<>();
        for (String model : Stream.of(profile.model(), profile.fallback()).filter(m -> m != null && !m.isBlank()).toList()) {
            long started = System.nanoTime();
            try {
                Reply reply = once(clients.get(task), profile, model, system, user, tools);
                attempts.add(new Attempt(reply.usage(), null, (System.nanoTime() - started) / 1_000_000));
                return new Reply(reply.tool(), reply.input(), reply.text(), attempts);
            } catch (LlmException e) {
                log.warn("llm task={} model={} failed cause={}", task, model, e.getMessage());
                Usage used = e.usage().model() != null ? e.usage() : new Usage(model, 0, 0, 0, 0, !model.equals(profile.model()));
                attempts.add(new Attempt(used, e.getMessage(), (System.nanoTime() - started) / 1_000_000));
                failed = e;
            }
        }
        throw new LlmException(failed.getMessage(), attempts);
    }

    private Reply once(AnthropicClient client, Profile profile, String model, String system, String user, List<Tool> tools) {
        MessageCreateParams.Builder params = MessageCreateParams.builder().model(model).maxTokens(profile.maxTokens())
                .outputConfig(OutputConfig.builder().effort(OutputConfig.Effort.of(profile.effort())).build())
                .systemOfTextBlockParams(List.of(TextBlockParam.builder().text(system)
                        .cacheControl(CacheControlEphemeral.builder().build()).build()))
                .addUserMessage(user);
        if (!tools.isEmpty()) {
            tools.forEach(tool -> params.addTool(com.anthropic.models.messages.Tool.builder().name(tool.name())
                    .description(tool.description()).strict(true)
                    .inputSchema(InputSchema.builder().properties(JsonValue.from(tool.properties()))
                            .required(List.copyOf(tool.properties().keySet()))
                            .putAdditionalProperty("additionalProperties", JsonValue.from(false)).build()).build()));
            params.toolChoice(ToolChoiceAuto.builder().disableParallelToolUse(true).build());
        }
        Message message;
        try {
            message = client.messages().create(params.build(), RequestOptions.builder().timeout(profile.timeout()).build());
        } catch (AnthropicServiceException e) {
            throw new LlmException("HTTP_" + e.statusCode());
        } catch (AnthropicException e) {
            throw new LlmException(e.getClass().getSimpleName());
        }
        com.anthropic.models.messages.Usage used = message.usage();
        Usage usage = new Usage(model, used.inputTokens(), used.outputTokens(), used.cacheReadInputTokens().orElse(0L),
                used.cacheCreationInputTokens().orElse(0L), !model.equals(profile.model()));
        StopReason stop = message.stopReason().orElse(StopReason.END_TURN);
        boolean called = stop.equals(StopReason.TOOL_USE);
        if (!called && !stop.equals(StopReason.END_TURN)) {
            throw new LlmException("STOPPED_" + stop.asString(), usage);
        }
        ToolUseBlock call = !called ? null : message.content().stream().flatMap(block -> block.toolUse().stream()).findFirst()
                .orElseThrow(() -> new LlmException("NO_TOOL_CALL", usage));
        String text = message.content().stream().flatMap(block -> block.text().stream()).map(t -> t.text()).collect(Collectors.joining(" "));
        return new Reply(call == null ? null : call.name(), call == null ? null : json.valueToTree(call._input().convert(Map.class)),
                text.strip(), usage);
    }
}
