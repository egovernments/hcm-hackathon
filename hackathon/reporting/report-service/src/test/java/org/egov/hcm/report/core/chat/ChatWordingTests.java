package org.egov.hcm.report.core.chat;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class ChatWordingTests {

    @Test
    void aLargeReportAsksTheUserToNarrowItDown() {
        assertThat(ChatService.large("en_IN", 3328182)).contains("about 3,328,182 rows").contains("Do you need all of it?");
        assertThat(ChatService.large("pt_MZ", 3328182)).contains("3.328.182 linhas");
        assertThat(ChatService.large(null, 5)).contains("about 5 rows");
    }
}
