package org.egov.fieldwatch;

import java.io.IOException;
import java.io.UncheckedIOException;
import org.egov.fieldwatch.config.TuningProperties;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.support.ResourcePropertySource;

/** The settings of application.properties, for tests that build classes without Spring. Nothing is repeated here. */
public final class TestSettings {
    private static final Binder BINDER = binder();
    public static final TuningProperties TUNING = BINDER.bind("fieldwatch.tuning", TuningProperties.class).get();

    private TestSettings() {}

    /** One value of application.properties, such as get("fieldwatch.live.look-back", Integer.class). */
    public static <T> T get(String name, Class<T> type) {
        return BINDER.bind(name, type).get();
    }

    private static Binder binder() {
        try {
            // Placeholders such as ${FIELDWATCH_X:default} resolve as in the engine: the default, unless the environment sets it.
            StandardEnvironment environment = new StandardEnvironment();
            environment.getPropertySources().addLast(new ResourcePropertySource("classpath:application.properties"));
            return Binder.get(environment);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
