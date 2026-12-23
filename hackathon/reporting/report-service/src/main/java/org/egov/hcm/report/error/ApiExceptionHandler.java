package org.egov.hcm.report.error;

import java.lang.reflect.Type;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.egov.hcm.report.api.InternalApi;
import org.egov.hcm.report.model.Error;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.ErrorResponse;
import org.egov.hcm.report.model.RequestInfo;
import org.egov.hcm.report.model.ResponseInfo;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.event.Level;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;

@RestControllerAdvice
public class ApiExceptionHandler extends RequestBodyAdviceAdapter {

    private static final Logger log = LoggerFactory.getLogger(ApiExceptionHandler.class);
    private static final String REQUEST_INFO = ApiExceptionHandler.class.getName() + ".requestInfo";
    private static final String CORRELATION_ID = ApiExceptionHandler.class.getName() + ".correlationId";
    private static final Pattern SAFE_ID = Pattern.compile("[A-Za-z0-9._:-]{1,128}");
    private static final String NOT_VALID = "The request is not valid.";

    private final ErrorCatalogue catalogue;

    public ApiExceptionHandler(ErrorCatalogue catalogue) {
        this.catalogue = catalogue;
    }

    @Override
    public boolean supports(MethodParameter parameter, Type targetType,
            Class<? extends HttpMessageConverter<?>> converterType) {
        return true;
    }

    @Override
    public Object afterBodyRead(Object body, HttpInputMessage inputMessage, MethodParameter parameter,
            Type targetType, Class<? extends HttpMessageConverter<?>> converterType) {
        RequestInfo info = requestInfoOf(body);
        if (info != null) {
            // An internal call has no end user; a run owner comes from the stored run, never from this field.
            if (InternalApi.class.isAssignableFrom(parameter.getContainingClass())) {
                info.setUserInfo(null);
            }
            RequestContextHolder.currentRequestAttributes().setAttribute(REQUEST_INFO, info, RequestAttributes.SCOPE_REQUEST);
        }
        return body;
    }

    @ExceptionHandler(ReportException.class)
    ResponseEntity<ErrorResponse> report(ReportException e) {
        return respond(e.code(), e.getMessage(), e.description(), e.params(), e);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ErrorResponse> unreadable(HttpMessageNotReadableException e) {
        return respond(ErrorCode.INVALID_REQUEST, NOT_VALID,
                "The body is not valid JSON or does not match the contract.", Map.of(), e);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ResponseEntity<ErrorResponse> invalid(MethodArgumentNotValidException e) {
        FieldError field = e.getBindingResult().getFieldError();
        if (field == null) {
            return respond(ErrorCode.INVALID_REQUEST, NOT_VALID, "Check the request against the contract.", Map.of(), e);
        }
        return respond(ErrorCode.INVALID_REQUEST, NOT_VALID, field.getField() + " " + field.getDefaultMessage(),
                Map.of("field", field.getField()), e);
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<ErrorResponse> unexpected(Exception e) {
        if (e instanceof org.springframework.web.ErrorResponse framework && framework.getStatusCode().is4xxClientError()) {
            return framework.getStatusCode().value() == 404
                    ? respond(ErrorCode.NOT_FOUND, "Not found.", "No operation at this path.", Map.of(), e)
                    : respond(ErrorCode.INVALID_REQUEST, NOT_VALID, "Check the request against the contract.", Map.of(), e);
        }
        return respond(ErrorCode.INTERNAL_ERROR, "Something went wrong.",
                "Quote the correlation id when reporting this.", Map.of(), e);
    }

    private ResponseEntity<ErrorResponse> respond(ErrorCode code, String message, String description,
            Map<String, String> params, Exception cause) {
        // The file has started: throwing drops the connection, so a cut file never looks complete.
        if (RequestContextHolder.currentRequestAttributes() instanceof ServletRequestAttributes servlet
                && servlet.getResponse() != null && servlet.getResponse().isCommitted()) {
            throw new IllegalStateException("response already started", cause);
        }
        ErrorCatalogue.Entry entry = catalogue.get(code);
        RequestInfo info = (RequestInfo) RequestContextHolder.currentRequestAttributes()
                .getAttribute(REQUEST_INFO, RequestAttributes.SCOPE_REQUEST);
        String correlationId = correlationId();
        if (code == ErrorCode.INTERNAL_ERROR) {
            log.error("code={} correlationId={}", code, correlationId, cause);
            params = Map.of("correlationId", correlationId);
        } else {
            log.atLevel(entry.status().is5xxServerError() ? Level.WARN : Level.INFO)
                    .log("code={} retryable={} correlationId={} cause={}", code, entry.retryable(), correlationId,
                            cause.getClass().getSimpleName());
        }
        ResponseInfo responseInfo = new ResponseInfo(ResponseInfo.StatusEnum.FAILED)
                .ts(System.currentTimeMillis())
                .correlationId(correlationId);
        if (info != null) {
            responseInfo.apiId(info.getApiId()).ver(info.getVer()).msgId(info.getMsgId());
        }
        Error error = new Error(code, message).description(description).params(params.isEmpty() ? null : params);
        return ResponseEntity.status(entry.status()).body(new ErrorResponse(responseInfo, List.of(error)));
    }

    public static String correlationId() {
        RequestAttributes attributes = RequestContextHolder.getRequestAttributes();
        if (attributes == null) {
            return null;
        }
        if (attributes.getAttribute(CORRELATION_ID, RequestAttributes.SCOPE_REQUEST) instanceof String known) {
            return known;
        }
        RequestInfo info = (RequestInfo) attributes.getAttribute(REQUEST_INFO, RequestAttributes.SCOPE_REQUEST);
        String correlationId = info != null && info.getCorrelationId() != null && SAFE_ID.matcher(info.getCorrelationId()).matches()
                ? info.getCorrelationId()
                : UUID.randomUUID().toString();
        attributes.setAttribute(CORRELATION_ID, correlationId, RequestAttributes.SCOPE_REQUEST);
        return correlationId;
    }

    private static RequestInfo requestInfoOf(Object body) {
        try {
            return body.getClass().getMethod("getRequestInfo").invoke(body) instanceof RequestInfo info ? info : null;
        } catch (ReflectiveOperationException e) {
            return null;
        }
    }
}
