package org.egov.fieldwatch;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/** Calls under /fieldwatch as one of the made-up users. */
public final class DigitCalls {
    private static final ObjectMapper JSON = new ObjectMapper();

    private DigitCalls() {}

    /** @param rest the part after RequestInfo, with single quotes */
    public static ResultActions call(MockMvc mvc, String user, String tenant, String path, String rest) throws Exception {
        String body = "{'RequestInfo':{'apiId':'fieldwatch','authToken':'" + TestUsers.signIn(mvc, user) + "'}" + (rest.isEmpty() ? "" : "," + rest) + "}";
        return mvc.perform(post("/fieldwatch" + path).queryParam("tenantId", tenant).contentType("application/json").content(body.replace('\'', '"')));
    }

    public static JsonNode body(ResultActions answer) throws Exception {
        return JSON.readTree(answer.andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8));
    }
}
