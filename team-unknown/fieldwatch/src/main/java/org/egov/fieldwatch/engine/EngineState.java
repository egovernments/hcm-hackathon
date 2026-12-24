package org.egov.fieldwatch.engine;

/** What the health call says about the campaign's data. */
public interface EngineState {
    /** not_configured, loading, not_analysed, ready or failed. */
    String state();
}
