package org.egov.hcm.report.api;

import java.nio.charset.StandardCharsets;
import org.egov.hcm.report.core.run.Downloads;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class FilesController {

    static final String PATH = "/files/";

    private final Downloads downloads;

    public FilesController(Downloads downloads) {
        this.downloads = downloads;
    }

    @GetMapping(PATH + "{token}")
    public ResponseEntity<InputStreamResource> file(@PathVariable("token") String token) {
        Downloads.Content content = downloads.open(token);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(content.file().contentType()))
                .cacheControl(CacheControl.noStore())
                .header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(content.file().fileName(), StandardCharsets.UTF_8).build().toString())
                .body(new InputStreamResource(content.stream()));
    }
}
