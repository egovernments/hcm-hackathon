package org.egov.hcm.report;

import org.egov.hcm.report.api.InternalApi;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.config.annotation.PathMatchConfigurer;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@SpringBootApplication
public class ReportServiceApplication implements WebMvcConfigurer {

    @Value("${report.api.base-path}")
    private String basePath;

    @Value("${report.api.internal-base-path}")
    private String internalBasePath;

    public static void main(String[] args) {
        SpringApplication.run(ReportServiceApplication.class, args);
    }

    @Override
    public void configurePathMatch(PathMatchConfigurer configurer) {
        configurer.addPathPrefix(internalBasePath, type -> InternalApi.class.isAssignableFrom(type));
        configurer.addPathPrefix(basePath, type -> type.isAnnotationPresent(RestController.class)
                && type.getPackageName().equals(InternalApi.class.getPackageName())
                && !InternalApi.class.isAssignableFrom(type));
    }
}
