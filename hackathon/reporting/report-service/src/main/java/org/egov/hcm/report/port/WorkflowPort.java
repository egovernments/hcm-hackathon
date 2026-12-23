package org.egov.hcm.report.port;

import java.util.Map;

public interface WorkflowPort {

    enum State { QUEUED, RUNNING, SUCCEEDED, FAILED, UNKNOWN }

    String trigger(String workflow, String runKey, Map<String, String> conf);

    State state(String workflow, String workflowRunId);

    void cancel(String workflow, String workflowRunId);
}
