package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

class ScheduleSearchTests extends ScheduleTestSupport {

    @Test
    void anotherUsersScheduleIsNotVisible() throws Exception {
        String id = created(owner, "key-search-01", daily("08:00", "UTC")).get("id").asString();
        when(clock.instant()).thenReturn(NOW.plusSeconds(60));
        created(owner, "key-search-02", daily("09:00", "UTC"));

        search(otherDistrict, Map.of(), 20, 0).andExpect(status().isOk()).andExpect(jsonPath("$.totalCount").value(0));
        search(otherDistrict, Map.of("contextId", CONTEXT), 20, 0).andExpect(jsonPath("$.totalCount").value(0));

        search(peer, Map.of("mine", true), 20, 0).andExpect(jsonPath("$.totalCount").value(0));
        search(peer, Map.of(), 20, 0).andExpect(jsonPath("$.totalCount").value(2));
        JsonNode page = body(search(owner, Map.of("contextId", CONTEXT), 1, 1).andExpect(status().isOk()));
        assertThat(page.get("totalCount").asInt()).isEqualTo(2);
        assertThat(page.get("schedules").size()).isEqualTo(1);
        assertThat(page.get("schedules").get(0).get("id").asString()).isEqualTo(id);
    }

    @Test
    void searchWithoutAnyScopeIsDenied() throws Exception {
        search(UUID.randomUUID().toString(), Map.of(), 20, 0).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.Errors[0].code").value("SCOPE_DENIED"));
    }
}
