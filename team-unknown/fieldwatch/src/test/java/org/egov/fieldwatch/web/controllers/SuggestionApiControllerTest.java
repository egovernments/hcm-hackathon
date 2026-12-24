package org.egov.fieldwatch.web.controllers;

import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;

import org.egov.fieldwatch.web.models.RequestInfoWrapper;
import org.egov.common.contract.request.RequestInfo;
import org.egov.fieldwatch.ai.RuleLearning;
import org.egov.fieldwatch.api.SuggestionService;
import org.egov.fieldwatch.engine.AreaNames;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

class SuggestionApiControllerTest {
    /** The dashboard stops asking once the run is done. Read the other way round, it could get "done" without the suggestions. */
    @Test
    void theRunIsReadBeforeItsSuggestions() {
        RuleLearning learning = mock(RuleLearning.class);
        RequestInfoWrapper request = new RequestInfoWrapper();
        request.setRequestInfo(new RequestInfo());
        new SuggestionApiController(learning, mock(SuggestionService.class), mock(AreaNames.class)).search(request);
        InOrder order = inOrder(learning);
        order.verify(learning).lastRun();
        order.verify(learning).suggestions();
    }
}
