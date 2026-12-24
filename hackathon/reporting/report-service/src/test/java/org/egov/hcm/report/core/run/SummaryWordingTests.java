package org.egov.hcm.report.core.run;

import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.never;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.egov.hcm.report.model.RunSummary;
import org.egov.hcm.report.model.RunSummary.SourceEnum;
import org.egov.hcm.report.core.usage.MeteredLlm;
import org.egov.hcm.report.port.LlmPort.LlmException;
import org.egov.hcm.report.port.LlmPort.Reply;
import org.egov.hcm.report.store.RunRepository.Run;
import org.junit.jupiter.api.Test;

class SummaryWordingTests {

    static final RunSummary TEMPLATE = new RunSummary("Rows in the report: 12. Lowest is Area A at 62.50%.", SourceEnum.TEMPLATE);

    final MeteredLlm llm = mock(MeteredLlm.class);
    final Run run = mock(Run.class);

    RunSummary worded(String text) {
        when(llm.available()).thenReturn(true);
        when(llm.ask(any(), any(), any(), any(), any())).thenReturn(new Reply(null, null, text, "test-model", 1, 1));
        return new SummaryWording(llm).reword(run, TEMPLATE);
    }

    @Test
    void aFaithfulRewordingIsUsed() {
        RunSummary summary = worded("The report has 12 rows, and Area A is lowest at 62.50%.");
        assertThat(summary.getSource()).isEqualTo(SourceEnum.MODEL);
        assertThat(summary.getText()).startsWith("The report has 12 rows");
    }

    @Test
    void anotherNumberAnotherOrderOrNoTextKeepsTheTemplate() {
        for (String text : new String[] {"The report has 13 rows, lowest 62.50%.", "Area A is at 62.50% in 12 rows.", "Area A is lowest.", "", "12 62.50 " + "x".repeat(1300)}) {
            assertThat(worded(text)).isSameAs(TEMPLATE);
        }
    }

    @Test
    void chatterThatRepeatsTheNumbersKeepsTheTemplate() {
        assertThat(worded("I see 12 rows and 62.50%. What should I do with them?")).isSameAs(TEMPLATE);
        assertThat(worded("Noted: 12, 62.50%.")).isSameAs(TEMPLATE);
    }

    @Test
    void oneSentenceIsNotSentToTheModel() {
        MeteredLlm llm = mock(MeteredLlm.class);
        when(llm.available()).thenReturn(true);
        RunSummary rows = new RunSummary("Rows in the report: 495.", SourceEnum.TEMPLATE);
        assertThat(new SummaryWording(llm).reword(run, rows)).isSameAs(rows);
        verify(llm, never()).ask(any(), any(), any(), any(), any());
    }

    @Test
    void withoutAModelTheTemplateIsUsed() {
        assertThat(new SummaryWording(llm).reword(run, TEMPLATE)).isSameAs(TEMPLATE);
        when(llm.available()).thenReturn(true);
        when(llm.ask(any(), any(), any(), any(), any())).thenThrow(new LlmException("HTTP_529"));
        assertThat(new SummaryWording(llm).reword(run, TEMPLATE)).isSameAs(TEMPLATE);
    }
}
