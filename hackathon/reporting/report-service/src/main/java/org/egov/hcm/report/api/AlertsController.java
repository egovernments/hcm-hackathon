package org.egov.hcm.report.api;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import org.egov.hcm.report.core.alert.AlertService;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.model.Alert;
import org.egov.hcm.report.model.AlertCreateRequest;
import org.egov.hcm.report.model.AlertResponse;
import org.egov.hcm.report.model.AlertSearchRequest;
import org.egov.hcm.report.model.AlertSearchRequestCriteria;
import org.egov.hcm.report.model.AlertSearchResponse;
import org.egov.hcm.report.model.AlertStatus;
import org.egov.hcm.report.model.Channel;
import org.egov.hcm.report.model.IdRequest;
import org.egov.hcm.report.store.AlertRepository;
import org.egov.hcm.report.store.Page;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AlertsController implements AlertsApi {

    private final AlertService alerts;

    public AlertsController(AlertService alerts) {
        this.alerts = alerts;
    }

    @Override
    public ResponseEntity<AlertResponse> createAlert(AlertCreateRequest request) {
        return ResponseEntity.ok(new AlertResponse(Responses.ok(request.getRequestInfo()),
                model(alerts.create(request.getRequestInfo(), request.getIdempotencyKey(), request.getAlert()))));
    }

    @Override
    public ResponseEntity<AlertSearchResponse> searchAlerts(AlertSearchRequest request) {
        AlertSearchRequestCriteria criteria = request.getCriteria();
        List<String> statuses = criteria.getStatus() == null ? null : criteria.getStatus().stream().map(AlertStatus::getValue).toList();
        Page<AlertRepository.Alert> page = alerts.search(Identity.of(request.getRequestInfo(), criteria.getTenantId()),
                criteria.getContextId(), statuses, Boolean.TRUE.equals(criteria.getMine()),
                request.getLimit() == null ? 20 : request.getLimit(), request.getOffset() == null ? 0 : request.getOffset());
        return ResponseEntity.ok(new AlertSearchResponse(Responses.ok(request.getRequestInfo()),
                page.items().stream().map(AlertsController::model).toList(), Math.toIntExact(page.totalCount())));
    }

    @Override
    public ResponseEntity<AlertResponse> cancelAlert(IdRequest request) {
        return ResponseEntity.ok(new AlertResponse(Responses.ok(request.getRequestInfo()),
                model(alerts.cancel(Identity.of(request.getRequestInfo(), request.getTenantId()), request.getId()))));
    }

    private static Alert model(AlertRepository.Alert a) {
        return new Alert(a.id(), a.tenantId(), a.contextId(), a.spec(), a.measure(), Alert.OpEnum.fromValue(a.op()), a.value(), a.owner(),
                a.recipients(), a.channels().stream().map(Channel::fromValue).toList(), AlertStatus.fromValue(a.status()), utc(a.createdAt()))
                .scopeKey(a.scopeKey()).effectiveEndDate(a.endDate()).lastCheckedAt(utc(a.lastCheckedAt())).lastFiredAt(utc(a.lastFiredAt()));
    }

    private static OffsetDateTime utc(Instant at) {
        return at == null ? null : at.atOffset(ZoneOffset.UTC);
    }
}
