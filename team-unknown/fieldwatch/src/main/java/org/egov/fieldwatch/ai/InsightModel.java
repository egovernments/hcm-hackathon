package org.egov.fieldwatch.ai;

/** Asks the AI for insights. Tests use a made-up one. */
public interface InsightModel {
    record Answer(Reply reply, String model, long inputTokens, long outputTokens) {}

    /** Whether there is an AI to ask. Without one, only standard insights are made. */
    boolean isOn();

    /**
     * @param facts the masked facts of one district, as JSON
     * @throws Unavailable when there is no usable answer; the caller then uses the standard insights
     */
    Answer analyse(String facts);

    /** The message is short, safe to log and holds no data. */
    class Unavailable extends RuntimeException {
        public Unavailable(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
