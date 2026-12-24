package org.egov.hcm.report.port;

import java.util.List;
import java.util.Map;
import tools.jackson.databind.JsonNode;

public interface LlmPort {

    enum Task { CHAT, WORDING }

    record Tool(String name, String description, Map<String, Object> properties) {
    }

    record Usage(String model, long inputTokens, long outputTokens, long cacheReadTokens, long cacheWriteTokens, boolean fallback) {

        public static final Usage NONE = new Usage(null, 0, 0, 0, 0, false);

        static Usage total(List<Attempt> attempts) {
            return attempts.stream().map(Attempt::usage).reduce((a, b) -> new Usage(b.model, a.inputTokens + b.inputTokens,
                    a.outputTokens + b.outputTokens, a.cacheReadTokens + b.cacheReadTokens, a.cacheWriteTokens + b.cacheWriteTokens, b.fallback))
                    .orElse(NONE);
        }
    }

    record Attempt(Usage usage, String error, long latencyMs) {
    }

    record Reply(String tool, JsonNode input, String text, List<Attempt> attempts) {

        public Reply {
            attempts = List.copyOf(attempts);
        }

        public Reply(String tool, JsonNode input, String text, Usage usage) {
            this(tool, input, text, List.of(new Attempt(usage, null, 0)));
        }

        public Reply(String tool, JsonNode input, String text, String model, long inputTokens, long outputTokens) {
            this(tool, input, text, new Usage(model, inputTokens, outputTokens, 0, 0, false));
        }

        public Usage usage() {
            return Usage.total(attempts);
        }

        public String model() {
            return usage().model();
        }

        public long inputTokens() {
            return usage().inputTokens();
        }

        public long outputTokens() {
            return usage().outputTokens();
        }
    }

    final class LlmException extends RuntimeException {

        private final List<Attempt> attempts;

        public LlmException(String reason) {
            this(reason, List.of());
        }

        public LlmException(String reason, Usage usage) {
            this(reason, List.of(new Attempt(usage, reason, 0)));
        }

        public LlmException(String reason, List<Attempt> attempts) {
            super(reason);
            this.attempts = List.copyOf(attempts);
        }

        public List<Attempt> attempts() {
            return attempts;
        }

        public Usage usage() {
            return Usage.total(attempts);
        }
    }

    boolean available();

    String model(Task task);

    Reply ask(Task task, String system, String user, List<Tool> tools);
}
