package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.ExampleObject;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.auth.Viewers;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@Tag(name = "5. Live updates")
class StreamController {
    private final LiveUpdates live;
    private final Viewers viewers;

    StreamController(LiveUpdates live, Viewers viewers) {
        this.live = live;
        this.viewers = viewers;
    }

    @GetMapping(value = "/api/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    @Operation(summary = "Stays open and tells which flags changed",
            description = "One message for each flag in the user's areas that is created, escalated or updated. Load the flag with GET /api/flags/{id}. "
                    + "Ends when the user signs out. 503 when too many are open: refresh on a timer instead.")
    @ApiResponse(responseCode = "200", content = @Content(mediaType = MediaType.TEXT_EVENT_STREAM_VALUE, schema = @Schema(type = "string"),
            examples = @ExampleObject("event:flag\ndata:{\"id\":1042,\"change\":\"updated\",\"status\":\"IN_REVIEW\",\"row_version\":2}\n\n")))
    ResponseEntity<SseEmitter> stream(@Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer, HttpServletRequest request) {
        SseEmitter emitter = live.open(viewer, viewers.of(request))
                .orElseThrow(() -> new ApiException(503, "TOO_MANY_OPEN", "Too many live connections. Refresh on a timer instead."));
        // The last header tells an nginx in front to pass each message on at once.
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header("X-Accel-Buffering", "no").body(emitter);
    }
}
