package org.egov.hcm.report.core.notification;

import org.egov.hcm.report.store.NotificationRepository.Notification;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class EmailChannel implements NotificationChannel {

    private static final Logger log = LoggerFactory.getLogger(EmailChannel.class);

    @Override
    public String code() {
        return "EMAIL";
    }

    @Override
    public String send(Notification n) {
        log.info("notification logged channel=EMAIL notificationId={} tenant={} eventType={} titleCode={} objectType={} objectId={}",
                n.id(), n.tenantId(), n.eventType(), n.titleCode(), n.objectType(), n.objectId());
        return "LOGGED";
    }
}
