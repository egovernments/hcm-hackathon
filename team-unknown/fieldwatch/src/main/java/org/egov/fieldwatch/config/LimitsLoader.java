package org.egov.fieldwatch.config;

import java.io.IOException;
import java.io.UncheckedIOException;
import org.springframework.boot.context.event.ApplicationEnvironmentPreparedEvent;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.context.ApplicationListener;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.support.ResourcePropertySource;

/**
 * Reads fieldwatch.limits as soon as the engine's settings are known, before any part of the engine is made, so that every part,
 * static helpers included, sees the same values.
 */
public class LimitsLoader implements ApplicationListener<ApplicationEnvironmentPreparedEvent> {
    @Override
    public void onApplicationEvent(ApplicationEnvironmentPreparedEvent event) {
        Limits.use(bind(event.getEnvironment()));
    }

    static Limits bind(ConfigurableEnvironment environment) {
        return Binder.get(environment).bind("fieldwatch.limits", Limits.class)
                .orElseThrow(() -> new IllegalStateException("fieldwatch.limits is missing from application.properties"));
    }

    /** Code run without the engine, such as a unit test, gets application.properties with the environment's values in it. */
    static Limits fromApplicationProperties() {
        StandardEnvironment environment = new StandardEnvironment();
        try {
            environment.getPropertySources().addLast(new ResourcePropertySource("classpath:application.properties"));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return bind(environment);
    }
}
