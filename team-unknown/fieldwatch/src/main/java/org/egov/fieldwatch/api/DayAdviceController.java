package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import org.egov.fieldwatch.ai.DayAdviceStore;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Tag(name = "6. Advice for the day")
class DayAdviceController {
    private final DayAdviceStore store;

    DayAdviceController(DayAdviceStore store) {
        this.store = store;
    }

    @GetMapping("/api/day-advice")
    @Operation(summary = "What to look at before the campaign day starts, for the user's areas", description = "Made in the background from the "
            + "records of the campaign day before. for_day is null until it is ready. from_day is null on the first campaign day.")
    DayAdviceStore.Day get(@Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return store.read(viewer).orElse(new DayAdviceStore.Day(null, null, null, null, null, List.of()));
    }
}
