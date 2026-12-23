package org.egov.hcm.report.core.chat;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class ChatWordingTests {

    @Test
    void aLargeReportAsksTheUserToNarrowItDown() {
        assertThat(ChatService.narrowDown(3328182, true)).isEqualTo("That is about 3,328,182 rows, which is too big to work with "
                + "comfortably. Shall we narrow it down? Tell me a district or a date range, or create the full file anyway.");
        assertThat(ChatService.narrowDown(5, false)).endsWith("Tell me a district or a date range.");
    }
}
