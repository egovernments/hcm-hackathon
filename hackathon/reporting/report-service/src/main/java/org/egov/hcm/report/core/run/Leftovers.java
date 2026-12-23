package org.egov.hcm.report.core.run;

import java.util.function.IntSupplier;
import org.egov.hcm.report.core.export.ExportTemp;
import org.egov.hcm.report.port.FileStorePort;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

@Component
public class Leftovers {

    private static final Logger log = LoggerFactory.getLogger(Leftovers.class);

    private final ExportTemp temp;
    private final FileStorePort files;
    private final RunSettings settings;

    public Leftovers(ExportTemp temp, FileStorePort files, RunSettings settings) {
        this.temp = temp;
        this.files = files;
        this.settings = settings;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void clean() {
        clean("directories", () -> temp.deleteOlderThan(settings.leftoverAge()));
        clean("files", () -> files.deleteUnreferenced(settings.leftoverAge()));
    }

    private static void clean(String what, IntSupplier cleanup) {
        try {
            log.info("leftover {} deleted={}", what, cleanup.getAsInt());
        } catch (RuntimeException e) {
            log.warn("leftover {} not cleaned cause={}", what, e.getClass().getSimpleName());
        }
    }
}
