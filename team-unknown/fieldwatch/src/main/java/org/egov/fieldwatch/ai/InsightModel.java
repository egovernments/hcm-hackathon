package org.egov.fieldwatch.ai;

/** Asks a language model for insights. Tests use a made-up one. */
public interface InsightModel {
    record Answer(Reply reply, String model, long inputTokens, long outputTokens) {}

    /** @throws Unavailable when there is no usable answer; the caller then uses the standard insights */
    Answer analyse(String instructions, String facts);

    /** The message is short, safe to log and holds no data. */
    class Unavailable extends RuntimeException {
        public Unavailable(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
