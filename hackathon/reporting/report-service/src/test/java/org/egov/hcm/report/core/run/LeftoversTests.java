package org.egov.hcm.report.core.run;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import org.egov.hcm.report.core.export.ExportTemp;
import org.egov.hcm.report.port.FileStorePort;
import org.junit.jupiter.api.Test;

class LeftoversTests {

    @Test
    void aFailingCleanupStopsNeitherTheOtherNorTheStart() {
        Duration age = Duration.ofHours(24);
        ExportTemp temp = mock(ExportTemp.class);
        FileStorePort files = mock(FileStorePort.class);
        when(temp.deleteOlderThan(age)).thenThrow(new IllegalStateException());
        when(files.deleteUnreferenced(age)).thenThrow(new IllegalStateException());
        new Leftovers(temp, files, new RunSettings(Duration.ofMinutes(1), Duration.ofMinutes(2), Duration.ofSeconds(5), 3,
                Duration.ofSeconds(5), 2.0, age)).clean();
        verify(files).deleteUnreferenced(age);
    }
}
