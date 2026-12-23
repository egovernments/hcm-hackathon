package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.UUID;
import org.junit.jupiter.api.Test;

class ScheduleCancelTests extends ScheduleTestSupport {

    @Test
    void onlyTheOwnerCancels() throws Exception {
        String id = created(owner, "key-cancel-01", daily("08:00", "UTC")).get("id").asString();

        cancel(otherDistrict, id).andExpect(status().isNotFound()).andExpect(jsonPath("$.Errors[0].code").value("NOT_FOUND"));
        cancel(peer, id).andExpect(status().isForbidden()).andExpect(jsonPath("$.Errors[0].code").value("FEATURE_NOT_ALLOWED"));
        cancel(owner, UUID.randomUUID().toString()).andExpect(status().isNotFound());

        cancel(owner, id).andExpect(status().isOk()).andExpect(jsonPath("$.schedule.status").value("CANCELLED"))
                .andExpect(jsonPath("$.schedule.nextRunAt").doesNotExist());
        cancel(owner, id).andExpect(status().isOk()).andExpect(jsonPath("$.schedule.status").value("CANCELLED"));
        assertThat(audits(id, "SCHEDULE_CANCELLED")).isEqualTo(1);
    }
}
