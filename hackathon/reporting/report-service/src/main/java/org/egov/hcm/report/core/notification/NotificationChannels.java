package org.egov.hcm.report.core.notification;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.springframework.stereotype.Component;

@Component
public class NotificationChannels {

    private final Map<String, NotificationChannel> byCode = new LinkedHashMap<>();
    private final Set<String> enabled;

    public NotificationChannels(List<NotificationChannel> channels, NotificationService.Settings settings) {
        for (NotificationChannel channel : channels) {
            if (byCode.put(channel.code(), channel) != null) {
                throw new IllegalStateException("two notification channels for code " + channel.code());
            }
        }
        for (String code : settings.channels()) {
            if (!byCode.containsKey(code)) {
                throw new IllegalStateException("report.notifications.channels names " + code + ", which has no channel");
            }
        }
        if (!settings.channels().contains(InAppChannel.CODE)) {
            throw new IllegalStateException("report.notifications.channels must include " + InAppChannel.CODE);
        }
        this.enabled = Set.copyOf(settings.channels());
    }

    public NotificationChannel get(String code) {
        if (code == null || !enabled.contains(code)) {
            throw new ReportException(ErrorCode.INVALID_REQUEST, "Channel not available",
                    "Use a channel listed in report.notifications.channels", Map.of("channel", String.valueOf(code)));
        }
        return byCode.get(code);
    }
}
