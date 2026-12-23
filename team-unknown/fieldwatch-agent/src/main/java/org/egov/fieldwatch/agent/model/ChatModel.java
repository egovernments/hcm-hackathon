package org.egov.fieldwatch.agent.model;

/** The language model behind the agent. It answers in the format of a record. The engine tries again, so a model never does. */
public interface ChatModel {
    /** An answer, with the model that gave it and its size, for the engine's record of calls. */
    record Answer<T>(T value, String model, long inputTokens, long outputTokens) {}

    /** @throws AgentException when there is no usable answer */
    <T> Answer<T> ask(Class<T> format, String instructions, String data);

    /** Whether it can take work: set up, with a key or an address. It does not call the model. */
    boolean ready();
}
