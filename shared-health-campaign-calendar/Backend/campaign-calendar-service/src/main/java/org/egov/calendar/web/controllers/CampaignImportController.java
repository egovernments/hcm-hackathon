package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.service.CampaignFileReader;
import org.egov.calendar.service.CampaignImportService;
import org.egov.calendar.service.auth.AuthService;
import org.egov.calendar.web.models.CampaignImportResult;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/** Lets a partner add many campaigns at once from a spreadsheet. */
@RestController
@RequestMapping("/v1/campaign")
@RequiredArgsConstructor
public class CampaignImportController {

    static final long MAX_BYTES = 2L * 1024 * 1024;

    private final CampaignImportService importService;
    private final AuthService authService;

    /**
     * Check a .csv or .xlsx file against the calendar before adding it: which campaigns are new, which are in the
     * calendar already and which rows have errors. Saves nothing; the same as _import with dryRun=true.
     */
    @PostMapping(value = "/_validate", consumes = MediaType.MULTIPART_FORM_DATA_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<CampaignImportResult> validateFile(
            @RequestPart("file") MultipartFile file,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization) throws IOException {
        return importFile(file, true, authorization);
    }

    /** Add the campaigns in a .csv or .xlsx file. With dryRun=true the file is only checked. */
    @PostMapping(value = "/_import", consumes = MediaType.MULTIPART_FORM_DATA_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<CampaignImportResult> importFile(
            @RequestPart("file") MultipartFile file,
            @RequestParam(name = "dryRun", defaultValue = "false") boolean dryRun,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization) throws IOException {
        var user = authService.userFrom(authorization).orElse(null);
        if (file.isEmpty()) {
            throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_FILE, "The file is empty");
        }
        if (file.getSize() > MAX_BYTES) {
            throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_FILE, "The file is larger than 2 MB");
        }
        Path tmp = Files.createTempFile("campaigns-", ".upload");
        try {
            file.transferTo(tmp);
            return ResponseEntity.ok(importService.importFile(tmp, file.getOriginalFilename(), dryRun, user));
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    /** An example file with the right columns. */
    @GetMapping("/import-template.csv")
    public ResponseEntity<String> template() {
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename("campaigns-template.csv").build().toString())
                .body("\uFEFF" + CampaignFileReader.TEMPLATE);
    }
}
