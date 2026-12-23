package org.egov.fieldwatch.agent;

/** An error of the contract. The message is safe to log and to send back: it holds no data. */
class AgentException extends RuntimeException {
    private final int status;
    private final String code;

    AgentException(int status, String code, String message, Throwable cause) {
        super(message, cause);
        this.status = status;
        this.code = code;
    }

    /** The model cannot be reached, or is too busy. Trying again later can help. */
    static AgentException unavailable(String message, Throwable cause) {
        return new AgentException(503, "MODEL_UNAVAILABLE", message, cause);
    }

    /** The model answered with something that cannot be used. Trying again can help. */
    static AgentException badAnswer(String message, Throwable cause) {
        return new AgentException(502, "BAD_ANSWER", message, cause);
    }

    /** Trying again would not help. */
    static AgentException refused(String message, Throwable cause) {
        return new AgentException(422, "NO_ANSWER", message, cause);
    }

    int status() {
        return status;
    }

    String code() {
        return code;
    }
}
