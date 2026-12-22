package org.egov.fieldwatch.api;

import java.util.List;

class ApiException extends RuntimeException {
    final int status;
    final Dto.ErrorBody body;

    ApiException(int status, String code, String message, String... fields) {
        super(message);
        this.status = status;
        this.body = new Dto.ErrorBody(code, message, List.of(fields));
    }
}
