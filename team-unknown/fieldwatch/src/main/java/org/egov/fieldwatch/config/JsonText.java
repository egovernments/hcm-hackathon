package org.egov.fieldwatch.config;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;

/** Writes our own records as JSON. They can always be written, so a failure is a mistake in the code and not something to handle. */
public final class JsonText {
    private JsonText() {}

    public static String of(ObjectMapper mapper, Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
