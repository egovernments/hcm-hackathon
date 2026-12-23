package org.egov.fieldwatch.agent;

/** The language model behind the agent. It answers in the format of a record. The engine tries again, so a model never does. */
interface ChatModel {
    /** @throws AgentException when there is no usable answer */
    <T> T ask(Class<T> format, String instructions, String data);
}
