package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.ExampleObject;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/flags/{id}")
@Tag(name = "1. Flag cycle")
class FlagCycleController {
    private final FlagService service;

    FlagCycleController(FlagService service) {
        this.service = service;
    }

    @PostMapping("/transition")
    @Operation(summary = "Move a flag one step", description = "context: " + Dto.CONTEXT_HELP)
    @io.swagger.v3.oas.annotations.parameters.RequestBody(content = @Content(examples = {
            @ExampleObject(name = "1. Start the review", value = "{\"action\": \"START_REVIEW\", \"row_version\": 1}"),
            @ExampleObject(name = "2. Confirm", value = "{\"action\": \"CONFIRM\", \"row_version\": 2, \"context\": {\"finding\": \"Checked by phone\"}}"),
            @ExampleObject(name = "3. Record the action", value = "{\"action\": \"RECORD_ACTION\", \"row_version\": 3, \"context\": {\"action_type\": \"CALL\"}}"),
            @ExampleObject(name = "4. Close", value = "{\"action\": \"CLOSE\", \"row_version\": 4, \"context\": {\"outcome\": \"Records corrected\"}}"),
            @ExampleObject(name = "Or dismiss", value = "{\"action\": \"DISMISS\", \"row_version\": 1, \"reason_code\": \"BULK_ENTRY\", \"note\": \"Entered later\"}")}))
    Dto.Flag transition(@PathVariable long id, @Valid @RequestBody Dto.TransitionRequest request, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return service.transition(id, request, viewer);
    }

    @PatchMapping("/context")
    @Operation(summary = "Update what is known about a flag without moving it", description = "context: " + Dto.CONTEXT_HELP)
    Dto.Flag updateContext(@PathVariable long id, @Valid @RequestBody Dto.ContextRequest request, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return service.updateContext(id, request, viewer);
    }
}
