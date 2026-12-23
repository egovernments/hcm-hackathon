package org.egov.fieldwatch.api;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.egov.fieldwatch.ai.FlagExplainer;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RestController;

/** Its own call, so a flag card never waits for Claude. */
@RestController
@Tag(name = "2. Anomaly details")
class WordingController {
    enum Source { AI, RULE }

    record Wording(String text, Source source) {}

    private final FlagService flags;
    private final FlagExplainer explainer;

    WordingController(FlagService flags, FlagExplainer explainer) {
        this.flags = flags;
        this.explainer = explainer;
    }

    @GetMapping("/api/flags/{id}/wording")
    @Operation(summary = "Why the flag was raised, in plain words",
            description = "source AI: written by Claude from the flag's numbers. source RULE: the rule's own sentence, when AI is off, late or not good enough.")
    Wording get(@PathVariable long id, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        Dto.Flag f = flags.get(id, viewer);
        return explainer.explain(new FlagExplainer.Subject(id, f.title(), f.explanation(), f.innocentReason(), f.measured(), f.threshold(),
                        f.rule().params(), f.evidence()))
                .map(text -> new Wording(text, Source.AI)).orElseGet(() -> new Wording(f.explanation(), Source.RULE));
    }
}
