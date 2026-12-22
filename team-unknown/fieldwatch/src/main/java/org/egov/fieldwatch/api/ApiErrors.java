package org.egov.fieldwatch.api;

import com.fasterxml.jackson.databind.JsonMappingException;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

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

    private static ResponseEntity<Dto.ErrorBody> bad(List<String> fields) {
        return ResponseEntity.unprocessableEntity().body(new Dto.ErrorBody("INVALID", "Check the marked fields.", fields));
    }
}
