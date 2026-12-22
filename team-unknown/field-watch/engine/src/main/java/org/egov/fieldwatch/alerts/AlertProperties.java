package org.egov.fieldwatch.alerts;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("fieldwatch.alerts")
public record AlertProperties(String from, String dashboardUrl) {}
