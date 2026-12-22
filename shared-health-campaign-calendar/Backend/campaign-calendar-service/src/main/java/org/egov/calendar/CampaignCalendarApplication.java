package org.egov.calendar;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

@SpringBootApplication
@ConfigurationPropertiesScan
public class CampaignCalendarApplication {

    public static void main(String[] args) {
        SpringApplication.run(CampaignCalendarApplication.class, args);
    }
}
