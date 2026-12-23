package org.egov.fieldwatch.agent.model;

/** An error of the contract. The message is safe to log and to send back: it holds no data. */
public class AgentException extends RuntimeException {
    private final int status;
    private final String code;

    public AgentException(int status, String code, String message, Throwable cause) {
        super(message, cause);
        this.status = status;
        this.code = code;
    }

    /** The model cannot be reached, or is too busy. Trying again later can help. */
    public static AgentException unavailable(String message, Throwable cause) {
        return new AgentException(503, "MODEL_UNAVAILABLE", message, cause);
    }

    /** The model answered with something that cannot be used. Trying again can help. */
    public static AgentException badAnswer(String message, Throwable cause) {
        return new AgentException(502, "BAD_ANSWER", message, cause);
    }

    /** Trying again would not help. */
    public static AgentException refused(String message, Throwable cause) {
        return new AgentException(422, "NO_ANSWER", message, cause);
    }

    /** The request holds something that looks like personal data or a link, so nothing was sent to the model. */
    public static AgentException sensitive(String field) {
        return new AgentException(422, "SENSITIVE_DATA", "Field " + field + " looks like personal data or a link, so nothing was sent to the model", null);
    }

    public int status() {
        return status;
    }

    public String code() {
        return code;
    }
}
