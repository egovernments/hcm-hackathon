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

        public Usage plus(Usage later) {
            return new Usage(later.model == null ? model : later.model, inputTokens + later.inputTokens, outputTokens + later.outputTokens,
                    cacheReadTokens + later.cacheReadTokens, cacheWriteTokens + later.cacheWriteTokens, later.model == null ? fallback : later.fallback);
        }
    }

    record Reply(String tool, JsonNode input, String text, Usage usage) {

        public Reply(String tool, JsonNode input, String text, String model, long inputTokens, long outputTokens) {
            this(tool, input, text, new Usage(model, inputTokens, outputTokens, 0, 0, false));
        }

        public String model() {
            return usage.model();
        }

        public long inputTokens() {
            return usage.inputTokens();
        }

        public long outputTokens() {
            return usage.outputTokens();
        }
    }

    final class LlmException extends RuntimeException {

        private final Usage usage;

        public LlmException(String reason) {
            this(reason, Usage.NONE);
        }

        public LlmException(String reason, Usage usage) {
            super(reason);
            this.usage = usage;
        }

        public Usage usage() {
            return usage;
        }
    }

    boolean available();

    String model(Task task);

    Reply ask(Task task, String system, String user, List<Tool> tools);
}
