package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/flags/{id}")
@Tag(name = "1. Flag cycle")
class FlagCycleController {
    private static final String ACTOR = "demo-supervisor"; // replace with the signed-in user
    private final FlagService service;

    FlagCycleController(FlagService service) {
        this.service = service;
    }

    @PostMapping("/transition")
    @Operation(summary = "Move a flag one step")
    Dto.Flag transition(@PathVariable long id, @Valid @RequestBody Dto.TransitionRequest request) {
        return service.transition(id, request, ACTOR);
    }

    @PatchMapping("/context")
    @Operation(summary = "Update what is known about a flag without moving it")
    Dto.Flag updateContext(@PathVariable long id, @Valid @RequestBody Dto.ContextRequest request) {
        return service.updateContext(id, request, ACTOR);
    }
}
