package org.egov.fieldwatch.ai;

import com.fasterxml.jackson.annotation.JsonPropertyDescription;

/** Asks a language model to say in plain words why a flag was raised. Tests use a made-up one. */
public interface WordingModel {
    record Text(@JsonPropertyDescription("One or two short sentences, at most 45 words") String text) {}

    record Answer(String text, String model) {}

    /** @throws InsightModel.Unavailable when there is no usable answer in time */
    Answer word(String instructions, String facts);
}
