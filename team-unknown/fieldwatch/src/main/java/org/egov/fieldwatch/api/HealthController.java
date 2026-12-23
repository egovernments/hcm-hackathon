package org.egov.fieldwatch.api;

import java.util.Map;
import org.egov.fieldwatch.engine.EngineRunner;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class HealthController {
    private final EngineRunner engine;

    HealthController(EngineRunner engine) {
        this.engine = engine;
    }

    /** data: not_configured, loading, ready or failed. */
    @GetMapping({"/health", "/fieldwatch/health"})
    Map<String, String> health() {
        return Map.of("status", "UP", "data", engine.state());
    }
}
