package org.egov.fieldwatch.web.access;

import com.fasterxml.jackson.databind.JsonMappingException;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.api.ApiException;
import org.egov.tracer.model.Error;
import org.egov.tracer.model.ErrorRes;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.util.StringUtils;
import org.springframework.validation.BindException;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** Errors in the shape and with the codes of the HCM services. Runs before the shared handler, which does not say which field is wrong. */
@Slf4j
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(basePackages = RequestAccess.CONTROLLERS)
class DigitErrors {
    /** Our code: HCM's code. Any other code is the same in both. */
    private static final Map<String, String> CODES = Map.of("NOT_FOUND", "NON_EXISTENT_ENTITY", "CHANGED", "MISMATCHED_ROW_VERSION",
            "INVALID", "INVALID_ENTITY");
    private static final Map<String, String> FIELDS = Map.of("reason_code", "workflow.reasonCode", "note", "workflow.comments",
            "area", "areaPath", "cursor", "offset", "from", "Metrics.fromDay", "to", "Metrics.toDay");
    /** Objects have a capital letter in the body. */
    private static final Pattern OBJECTS = Pattern.compile("^(flag|activity|rule|insight|suggestion|question|case|penalty|campaign)\\b");

    @ExceptionHandler
    ResponseEntity<ErrorRes> known(ApiException e) {
        // HCM services answer a wrong request with 400. Only these say something the caller must handle differently.
        int status = List.of(401, 403, 429, 503).contains(e.status) ? e.status : 400;
        return answer(status, CODES.getOrDefault(e.body.code(), e.body.code()), e.body.message(),
                e.body.fields().stream().map(f -> FIELDS.getOrDefault(f, f)).toList());
    }

    @ExceptionHandler
    ResponseEntity<ErrorRes> invalid(BindException e) {
        return wrong(e.getFieldErrors().stream().map(f -> f.getField().replaceFirst("^flagCase\\b", "case")) // "case" cannot be a name in Java
                .map(f -> OBJECTS.matcher(f).replaceFirst(m -> StringUtils.capitalize(m.group()))).toList());
    }

    @ExceptionHandler
    ResponseEntity<ErrorRes> unreadable(HttpMessageNotReadableException e) {
        return wrong(e.getCause() instanceof JsonMappingException m
                ? List.of(m.getPath().stream().map(p -> String.valueOf(p.getFieldName())).collect(Collectors.joining(".")))
                : List.of());
    }

    /** Text or dates that Postgres cannot store. */
    @ExceptionHandler
    ResponseEntity<ErrorRes> notStorable(DataIntegrityViolationException e) {
        return wrong(List.of());
    }

    /** What went wrong stays in our log. The caller learns only that it was not their fault. */
    @ExceptionHandler
    ResponseEntity<ErrorRes> unexpected(Exception e) {
        if (e instanceof IOException) return null; // the browser is gone
        if (e instanceof ErrorResponse refused) {
            return answer(refused.getStatusCode().value(), "INVALID_ENTITY", "The request does not fit this call.", List.of());
        }
        log.error("Call failed", e);
        return answer(500, "INTERNAL_SERVER_ERROR", "Something went wrong here. Try again later.", List.of());
    }

    private static ResponseEntity<ErrorRes> wrong(List<String> fields) {
        return answer(400, "INVALID_ENTITY", "Check the marked fields.", fields);
    }

    /** Always JSON, also when the caller asked for a stream of events. */
    private static ResponseEntity<ErrorRes> answer(int status, String code, String message, List<String> fields) {
        Error error = new Error();
        error.setCode(code);
        error.setMessage(message);
        error.setParams(fields);
        ErrorRes body = new ErrorRes();
        body.setErrors(List.of(error));
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_JSON).body(body);
    }
}
