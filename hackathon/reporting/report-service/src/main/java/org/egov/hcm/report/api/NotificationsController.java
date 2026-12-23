package org.egov.hcm.report.api;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.model.Notification;
import org.egov.hcm.report.model.NotificationAcknowledgeRequest;
import org.egov.hcm.report.model.NotificationAcknowledgeResponse;
import org.egov.hcm.report.model.NotificationEventType;
import org.egov.hcm.report.model.NotificationObjectRef;
import org.egov.hcm.report.model.NotificationSearchRequest;
import org.egov.hcm.report.model.NotificationSearchRequestCriteria;
import org.egov.hcm.report.model.NotificationSearchResponse;
import org.egov.hcm.report.model.RequestInfo;
import org.egov.hcm.report.model.ResponseInfo;
import org.egov.hcm.report.store.NotificationRepository;
import org.egov.hcm.report.store.Page;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class NotificationsController implements NotificationsApi {

    private final NotificationRepository notifications;

    public NotificationsController(NotificationRepository notifications) {
        this.notifications = notifications;
    }

    @Override
    public ResponseEntity<NotificationSearchResponse> searchNotifications(NotificationSearchRequest request) {
        NotificationSearchRequestCriteria criteria = request.getCriteria();
        Identity identity = Identity.of(request.getRequestInfo(), criteria.getTenantId());
        UUID me = UUID.fromString(identity.uuid());
        Page<NotificationRepository.Notification> page = notifications.search(new NotificationRepository.Query(
                identity.tenantId(), me, Boolean.TRUE.equals(criteria.getUnreadOnly()),
                criteria.getSince() == null ? null : criteria.getSince().toInstant(),
                criteria.getEventTypes() == null ? null : criteria.getEventTypes().stream().map(NotificationEventType::getValue).toList(),
                request.getLimit() == null ? 20 : request.getLimit(), request.getOffset() == null ? 0 : request.getOffset()));
        long unread = notifications.unreadCount(identity.tenantId(), me);
        return ResponseEntity.ok(new NotificationSearchResponse(responseInfo(request.getRequestInfo()),
                page.items().stream().map(NotificationsController::notification).toList(),
                Math.toIntExact(page.totalCount()), Math.toIntExact(unread)));
    }

    @Override
    public ResponseEntity<NotificationAcknowledgeResponse> acknowledgeNotifications(NotificationAcknowledgeRequest request) {
        Identity identity = Identity.of(request.getRequestInfo(), request.getTenantId());
        List<NotificationRepository.Notification> read = notifications.acknowledge(identity.tenantId(),
                UUID.fromString(identity.uuid()), new LinkedHashSet<>(request.getIds()), Instant.now());
        return ResponseEntity.ok(new NotificationAcknowledgeResponse(responseInfo(request.getRequestInfo()),
                read.stream().map(NotificationsController::notification).toList()));
    }

    private static ResponseInfo responseInfo(RequestInfo info) {
        return new ResponseInfo(ResponseInfo.StatusEnum.SUCCESSFUL)
                .apiId(info.getApiId()).ver(info.getVer()).msgId(info.getMsgId())
                .resMsgId(UUID.randomUUID().toString()).ts(System.currentTimeMillis());
    }

    private static Notification notification(NotificationRepository.Notification n) {
        return new Notification(n.id(), NotificationEventType.fromValue(n.eventType()), n.titleCode(), n.text(),
                new NotificationObjectRef(NotificationObjectRef.TypeEnum.fromValue(n.objectType()), n.objectId()),
                OffsetDateTime.ofInstant(n.createdAt(), ZoneOffset.UTC))
                .readAt(n.readAt() == null ? null : OffsetDateTime.ofInstant(n.readAt(), ZoneOffset.UTC));
    }
}
