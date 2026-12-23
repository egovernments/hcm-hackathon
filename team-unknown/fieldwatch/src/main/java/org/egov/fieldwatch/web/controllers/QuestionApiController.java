package org.egov.fieldwatch.web.controllers;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.egov.common.utils.ResponseInfoFactory;
import org.egov.fieldwatch.ai.Asker;
import org.egov.fieldwatch.api.QuestionService;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.web.access.WorkerNames;
import org.egov.fieldwatch.web.models.AnswerResponse;
import org.egov.fieldwatch.web.models.QuestionBulkResponse;
import org.egov.fieldwatch.web.models.QuestionRequest;
import org.egov.fieldwatch.web.models.RequestInfoWrapper;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Ask FieldWatch. The AI reads only the masked question and picks a lookup; the engine runs it in the user's own areas. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/question")
@Tag(name = "DIGIT 8. Ask FieldWatch")
class QuestionApiController {
    private final QuestionService service;
    private final Asker asker;
    private final WorkerNames names;

    @PostMapping("/v1/_search")
    @Operation(summary = "Questions that fit the user's flags now, and whether users may type their own")
    ResponseEntity<QuestionBulkResponse> search(@RequestBody RequestInfoWrapper request, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return ResponseEntity.ok(QuestionBulkResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true))
                .typed(asker.isOn()).questions(asker.suggestions(viewer)).build());
    }

    @PostMapping("/v1/_answer")
    @Operation(summary = "Answer a question about this campaign, in the user's areas and below", description = "Send text, with up to three earlier questions, or readyMade with "
            + "the id of a ready-made question or of a next one from an answer. The AI reads only what sentToAi shows and the names of the rules, never a flag or an answer. "
            + "503 AI_AWAY when it does not answer in time, 429 TOO_MANY after too many questions in one minute. Changes nothing.")
    ResponseEntity<AnswerResponse> answer(@Valid @RequestBody QuestionRequest request, @Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        QuestionRequest.Question asked = request.getQuestion();
        Asker.Answer answer = asked.getReadyMade() != null ? service.readyMade(names.toPseudonyms(asked.getReadyMade()), viewer)
                : service.typed(names.toPseudonyms(asked.getText()),
                        asked.getEarlier() == null ? null : asked.getEarlier().stream().map(names::toPseudonyms).toList(), viewer);
        return ResponseEntity.ok(AnswerResponse.builder().responseInfo(ResponseInfoFactory.createResponseInfo(request.getRequestInfo(), true)).answer(answer).build());
    }
}
