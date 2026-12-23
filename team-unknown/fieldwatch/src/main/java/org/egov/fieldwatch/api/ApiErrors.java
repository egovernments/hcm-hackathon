package org.egov.fieldwatch.api;

import com.fasterxml.jackson.databind.JsonMappingException;
import java.io.IOException;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/** Errors of the old calls. Runs before the shared HCM handler, which would change their shape. */
@Slf4j
@Order(Ordered.HIGHEST_PRECEDENCE + 1)
@RestControllerAdvice
class ApiErrors {
    /** Always JSON, also when the caller asked for a stream of events. */
    @ExceptionHandler
    ResponseEntity<Dto.ErrorBody> known(ApiException e) {
        return ResponseEntity.status(e.status).contentType(MediaType.APPLICATION_JSON).body(e.body);
    }

    @ExceptionHandler
    ResponseEntity<Dto.ErrorBody> invalid(MethodArgumentNotValidException e) {
        return bad(e.getFieldErrors().stream().map(f -> f.getField().replaceAll("([A-Z])", "_$1").toLowerCase(Locale.ROOT)).toList());
    }

    @ExceptionHandler
    ResponseEntity<Dto.ErrorBody> unreadable(HttpMessageNotReadableException e) {
        return bad(e.getCause() instanceof JsonMappingException m
                ? List.of(m.getPath().stream().map(p -> String.valueOf(p.getFieldName())).collect(Collectors.joining(".")))
                : List.of());
    }

    @ExceptionHandler
    ResponseEntity<Dto.ErrorBody> wrongType(MethodArgumentTypeMismatchException e) {
        return bad(List.of(e.getName()));
    }

    /** Text or dates that Postgres cannot store, such as a zero character or the year 9999999. */
    @ExceptionHandler
    ResponseEntity<Dto.ErrorBody> notStorable(DataIntegrityViolationException e) {
        return bad(List.of());
    }

    /** Refused by Spring, such as an unknown address, or a fault of ours. The details stay in our log. */
    @ExceptionHandler
    ResponseEntity<Dto.ErrorBody> other(Exception e) {
        if (e instanceof IOException) return null; // the browser is gone
        if (e instanceof ErrorResponse refused) {
            return ResponseEntity.status(refused.getStatusCode()).contentType(MediaType.APPLICATION_JSON)
                    .body(new Dto.ErrorBody("INVALID", "There is no such call.", List.of()));
        }
        log.error("Call failed", e);
        return ResponseEntity.internalServerError().contentType(MediaType.APPLICATION_JSON)
                .body(new Dto.ErrorBody("INTERNAL_SERVER_ERROR", "Something went wrong here. Try again later.", List.of()));
    }

    private static ResponseEntity<Dto.ErrorBody> bad(List<String> fields) {
        return ResponseEntity.unprocessableEntity().body(new Dto.ErrorBody("INVALID", "Check the marked fields.", fields));
    }
}
