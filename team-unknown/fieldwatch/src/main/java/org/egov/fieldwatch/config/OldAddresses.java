package org.egov.fieldwatch.config;

import java.io.BufferedReader;
import java.io.StringReader;
import org.apache.catalina.LifecycleException;
import org.apache.catalina.valves.rewrite.RewriteValve;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.embedded.tomcat.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** /api, /health and /docs without the context path still answer, until the dashboard and the published links use the new addresses. */
@Configuration
class OldAddresses {
    @Bean
    WebServerFactoryCustomizer<TomcatServletWebServerFactory> addContextPath(@Value("${server.servlet.context-path}") String contextPath) {
        String rule = "RewriteRule ^/(api/.*|health|docs)$ " + contextPath + "/$1 [L]";
        return factory -> factory.addEngineValves(new RewriteValve() {
            @Override
            protected void startInternal() throws LifecycleException {
                super.startInternal();
                parse(new BufferedReader(new StringReader(rule)));
            }
        });
    }
}
