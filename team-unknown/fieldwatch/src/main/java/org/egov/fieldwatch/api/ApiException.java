package org.egov.fieldwatch.api;

import java.util.List;

/** A refusal the caller can act on: a code, a sentence and the fields it is about. */
public class ApiException extends RuntimeException {
    public final int status;
    public final Dto.ErrorBody body;

    public ApiException(int status, String code, String message, String... fields) {
        super(message);
        this.status = status;
        this.body = new Dto.ErrorBody(code, message, List.of(fields));
    }
}
