package org.egov.calendar.exception;

import lombok.Getter;
import org.springframework.http.HttpStatus;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/** Business error with one or more code/message pairs, returned as a DIGIT-style Errors list. */
@Getter
public class CustomException extends RuntimeException {

    private final transient Map<String, String> errors;
    private final HttpStatus status;

    public CustomException(String code, String message) {
        this(Map.of(code, message), HttpStatus.BAD_REQUEST);
    }

    public CustomException(String code, String message, HttpStatus status) {
        this(Map.of(code, message), status);
    }

    public CustomException(Map<String, String> errors) {
        this(errors, HttpStatus.BAD_REQUEST);
    }

    public CustomException(Map<String, String> errors, HttpStatus status) {
        super(String.join("; ", errors.values()));
        this.errors = Collections.unmodifiableMap(new LinkedHashMap<>(errors));
        this.status = status;
    }
}
