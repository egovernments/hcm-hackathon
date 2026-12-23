package org.egov.hcm.report.core.notification;

import org.egov.hcm.report.store.NotificationRepository.Notification;

public interface NotificationChannel {

    String code();

    String send(Notification notification);
}
