package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.ai.DayAdviceStore;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.web.models.AdviceBulkResponse;
import org.egov.fieldwatch.web.models.AdviceBulkResponse.Advice;
import org.egov.fieldwatch.web.models.RequestInfoWrapper;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** What to look at before the campaign day starts. Advice raises no flag and changes nothing. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/fieldwatch/advice")
@Tag(name = "DIGIT 5. Advice for the day")
class AdviceApiController {
    private final DayAdviceStore store;

    @PostMapping("/v1/_search")
    @Operation(summary = "Advice for the loaded campaign day, for the user's areas", description = "Made in the background from the records of the campaign "
            + "day before. forDay is null until it is ready. fromDay is null on the first campaign day.")
    ResponseEntity<AdviceBulkResponse> search(@RequestBody RequestInfoWrapper request, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        DayAdviceStore.Day day = store.read(viewer).orElse(new DayAdviceStore.Day(null, null, null, null, null, List.of()));
        List<Advice> advice = day.items().stream().map(a -> Advice.builder().id(a.id()).areaPath(a.areaPath()).title(a.title()).message(a.message())
                .step(a.step()).source(a.source()).build()).toList();
        return ResponseEntity.ok(AdviceBulkResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .totalCount((long) advice.size()).forDay(day.forDay()).fromDay(day.fromDay()).comparedWith(day.comparedWith()).problem(day.problem())
                .sent(day.sent()).advice(advice).build());
    }
}
