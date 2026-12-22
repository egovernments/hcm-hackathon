package org.egov.calendar.service.notify;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Every morning (calendar.mail.reminder-cron, in calendar.timezone): reminders before the earlier start date. */
@Slf4j
@Component
@RequiredArgsConstructor
public class ReminderScheduler {

    private final NotificationService notifications;

    @Scheduled(cron = "${calendar.mail.reminder-cron:0 0 7 * * *}", zone = "${calendar.timezone:UTC}")
    public void daily() {
        int n = notifications.sendReminders();
        if (n > 0) {
            log.info("Wrote {} reminder email(s)", n);
        }
    }
}
