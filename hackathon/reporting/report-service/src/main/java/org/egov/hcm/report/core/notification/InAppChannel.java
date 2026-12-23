package org.egov.hcm.report.core.notification;

import org.egov.hcm.report.store.NotificationRepository.Notification;
import org.springframework.stereotype.Component;

@Component
public class InAppChannel implements NotificationChannel {

    public static final String CODE = "IN_APP";

    @Override
    public String code() {
        return CODE;
    }

    // The stored row is the in-app entry, so there is nothing left to send.
    @Override
    public String send(Notification notification) {
        return "SENT";
    }
}
