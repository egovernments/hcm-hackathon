package org.egov.calendar.exception;

import com.fasterxml.jackson.databind.exc.InvalidFormatException;
import lombok.extern.slf4j.Slf4j;
import org.egov.calendar.service.ResponseInfoFactory;
import org.egov.calendar.web.models.ErrorDetail;
import org.egov.calendar.web.models.ErrorRes;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.util.Arrays;
import java.util.List;
import java.util.stream.Collectors;

/**
 * Turns every error into a DIGIT-style ErrorRes. Internal details (SQL, stack traces) are logged,
 * never returned.
 */
@Slf4j
@RestControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(CustomException.class)
    public ResponseEntity<ErrorRes> handleCustom(CustomException ex) {
        List<ErrorDetail> errors = ex.getErrors().entrySet().stream()
                .map(e -> ErrorDetail.builder().code(e.getKey()).message(e.getValue()).build())
                .toList();
        return build(ex.getStatus(), errors);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ErrorRes> handleUnreadable(HttpMessageNotReadableException ex) {
        log.debug("Unreadable request body", ex);
        if (ex.getCause() instanceof InvalidFormatException bad && bad.getTargetType() != null
                && bad.getTargetType().isEnum()) {
            String field = bad.getPath().stream()
                    .map(r -> r.getFieldName() != null ? r.getFieldName() : "[" + r.getIndex() + "]")
                    .collect(Collectors.joining(".")).replace(".[", "[");
            return build(HttpStatus.BAD_REQUEST, ErrorCodes.INVALID_REQUEST_BODY,
                    "'" + bad.getValue() + "' is not allowed for " + field + ". Allowed: "
                            + Arrays.toString(bad.getTargetType().getEnumConstants()));
        }
        return build(HttpStatus.BAD_REQUEST, ErrorCodes.INVALID_REQUEST_BODY,
                "Request body is missing or is not valid JSON for this API");
    }

    @ExceptionHandler({MethodArgumentTypeMismatchException.class, MissingServletRequestParameterException.class})
    public ResponseEntity<ErrorRes> handleBadParameter(Exception ex) {
        return build(HttpStatus.BAD_REQUEST, ErrorCodes.INVALID_PARAMETER, ex.getMessage());
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<ErrorRes> handleMethod(HttpRequestMethodNotSupportedException ex) {
        return build(HttpStatus.METHOD_NOT_ALLOWED, ErrorCodes.METHOD_NOT_ALLOWED, ex.getMessage());
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    public ResponseEntity<ErrorRes> handleMediaType(HttpMediaTypeNotSupportedException ex) {
        return build(HttpStatus.UNSUPPORTED_MEDIA_TYPE, ErrorCodes.UNSUPPORTED_MEDIA_TYPE,
                "Content-Type must be application/json");
    }

    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<ErrorRes> handleNotFound(NoResourceFoundException ex) {
        return build(HttpStatus.NOT_FOUND, ErrorCodes.NOT_FOUND, "No API at this path");
    }

    @ExceptionHandler(DataAccessException.class)
    public ResponseEntity<ErrorRes> handleDatabase(DataAccessException ex) {
        log.error("Database error", ex);
        return build(HttpStatus.INTERNAL_SERVER_ERROR, ErrorCodes.DATABASE_ERROR,
                "The calendar database could not complete the request");
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ErrorRes> handleUnexpected(Exception ex) {
        log.error("Unexpected error", ex);
        return build(HttpStatus.INTERNAL_SERVER_ERROR, ErrorCodes.INTERNAL_ERROR, "Unexpected server error");
    }

    private ResponseEntity<ErrorRes> build(HttpStatus status, String code, String message) {
        return build(status, List.of(ErrorDetail.builder().code(code).message(message).build()));
    }

    private ResponseEntity<ErrorRes> build(HttpStatus status, List<ErrorDetail> errors) {
        ErrorRes body = ErrorRes.builder()
                .responseInfo(ResponseInfoFactory.create(null, false))
                .errors(errors)
                .build();
        // JSON even when the caller asked for a calendar file
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_JSON).body(body);
    }
}
