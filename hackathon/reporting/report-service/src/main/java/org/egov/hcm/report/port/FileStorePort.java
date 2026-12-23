package org.egov.hcm.report.port;

import java.io.InputStream;
import java.nio.file.Path;
import java.time.Duration;

public interface FileStorePort {

    String put(String tenantId, Path file, String fileName, String contentType);

    InputStream open(String tenantId, String reference);

    void delete(String tenantId, String reference);

    default int deleteUnreferenced(Duration olderThan) {
        return 0;
    }
}
