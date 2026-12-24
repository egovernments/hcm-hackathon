package org.egov.fieldwatch.api;

import java.util.Map;
import org.egov.fieldwatch.engine.EngineState;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class HealthController {
    private final EngineState engine;

    HealthController(EngineState engine) {
        this.engine = engine;
    }

    /** data: not_configured, loading, not_analysed, ready or failed. */
    @GetMapping("/health")
    Map<String, String> health() {
        return Map.of("status", "UP", "data", engine.state());
    }
}
