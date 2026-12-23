package org.egov.fieldwatch;

import org.egov.tracer.config.TracerConfiguration;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.context.annotation.Import;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
@ConfigurationPropertiesScan
@Import(TracerConfiguration.class)
public class FieldWatchApplication {
    public static void main(String[] args) {
        SpringApplication.run(FieldWatchApplication.class, args);
    }
}
