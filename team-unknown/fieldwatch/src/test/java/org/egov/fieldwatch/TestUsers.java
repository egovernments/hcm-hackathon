package org.egov.fieldwatch;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;

/** Made-up users for tests. Each one's password is PASSWORD; their areas come from the assignment rows a test inserts. */
public final class TestUsers {
    static final String PASSWORD = "test-password";
    // Lowest bcrypt cost, to keep tests fast.
    private static final String HASH = new BCryptPasswordEncoder(4).encode(PASSWORD);

    private TestUsers() {}

    public static String hash() {
        return HASH;
    }

    public static String all() {
        return String.join(",", "s1:" + HASH, "s10:" + HASH, "d:" + HASH, "nobody:" + HASH);
    }

    public static String body(String userId, String password) {
        return "{\"user_id\":\"" + userId + "\",\"password\":\"" + password + "\"}";
    }

    public static String signIn(MockMvc mvc, String userId) throws Exception {
        String json = mvc.perform(post("/api/login").contentType("application/json").content(body(userId, PASSWORD)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(json, "$.token");
    }
}
