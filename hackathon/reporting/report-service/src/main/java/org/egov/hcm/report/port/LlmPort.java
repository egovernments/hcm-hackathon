package org.egov.hcm.report.port;

import java.util.List;
import java.util.Map;
import tools.jackson.databind.JsonNode;

public interface LlmPort {

    enum Task { CHAT, WORDING }

    record Tool(String name, String description, Map<String, Object> properties) {
    }

    record Reply(String tool, JsonNode input, String text, String model, long inputTokens, long outputTokens) {
    }

    final class LlmException extends RuntimeException {
        public LlmException(String reason) {
            super(reason);
        }
    }

    boolean available();

    Reply ask(Task task, String system, String user, List<Tool> tools);
}
