package org.egov.hcm.report.error;

import java.util.Map;
import org.egov.hcm.report.model.ErrorCode;

public class ReportException extends RuntimeException {

    private final ErrorCode code;
    private final String description;
    private final Map<String, String> params;

    public ReportException(ErrorCode code, String message, String description, Map<String, String> params) {
        super(message);
        this.code = code;
        this.description = description;
        this.params = Map.copyOf(params);
    }

    public ErrorCode code() {
        return code;
    }

    public String description() {
        return description;
    }

    public Map<String, String> params() {
        return params;
    }
}
