package org.egov.hcm.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.dhatim.fastexcel.reader.ReadableWorkbook;
import org.dhatim.fastexcel.reader.Row;
import org.egov.hcm.report.core.export.ExportSettings;
import org.egov.hcm.report.core.insight.InsightRefresher;
import org.egov.hcm.report.core.scope.TestScopes;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.AnalyticsStorePort;
import org.egov.hcm.report.port.FileStorePort;
import org.egov.hcm.report.port.LocalizationPort;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.Run;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.openpdf.text.pdf.PdfReader;
import org.openpdf.text.pdf.parser.PdfTextExtractor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import tools.jackson.databind.JsonNode;

@TestPropertySource(properties = {"report.run.heartbeat=PT0.1S", "report.run.retry-delay=PT0.01S",
        "report.export.temp-dir=target/export-execute-tests"})
class ReportExecuteTests extends ReportFixture {

    @Value("${report.internal.credential}")
    String credential;

    @MockitoSpyBean
    RunRepository runs;

    @Autowired
    ExportSettings export;

    @MockitoSpyBean
    FileStorePort files;

    @MockitoSpyBean
    AnalyticsStorePort store;

    @MockitoBean
    LocalizationPort localization;

    @MockitoBean
    InsightRefresher insights;

    @BeforeEach
    void roles() {
        doReturn(List.of(DISTRICT)).when(directory).roles(any(), any());
        doAnswer(call -> Map.of("BND_DISTRICT_A1", "District One", "HCM_REPORT_COLUMN_BENEFICIARY_NAME", "Name of child",
                "DISTRICT", "District")).when(localization).labels(anyString(), any(), any());
    }

    @AfterEach
    void noTempFilesAreLeft() throws Exception {
        if (Files.exists(export.tempDir())) {
            for (int i = 0; i < 100 && export.tempDir().toFile().list().length > 0; i++) {
                Thread.sleep(50);
            }
            assertThat(export.tempDir()).isEmptyDirectory();
        }
    }

    String create(String role, Map<String, Object> spec) throws Exception {
        Map<String, Object> body = Map.of("spec", spec, "idempotencyKey", "key-" + UUID.randomUUID(), "acknowledgeLarge", true);
        return body(call("_create", OWNER, role, body).andExpect(status().isOk())).at("/run/id").asString();
    }

    String execute(String id) throws Exception {
        Map<String, Object> body = new HashMap<>(Map.of("RequestInfo", Map.of("apiId", "test-dag"), "tenantId", "tenant.a",
                "runId", id, "workflowRunId", "report__" + id));
        return json.readTree(mvc.perform(post("/report-service-internal/v1/internal/runs/_execute")
                        .header("Authorization", "Bearer " + credential).contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(body))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString()).at("/run/status").asString();
    }

    Run run(String id) {
        return runs.findForExecution(UUID.fromString(id), "tenant.a").orElseThrow();
    }

    Run finished(String id) throws Exception {
        long end = System.nanoTime() + Duration.ofSeconds(30).toNanos();
        while (List.of("QUEUED", "RUNNING").contains(run(id).status()) && System.nanoTime() < end) {
            Thread.sleep(50);
        }
        return run(id);
    }

    Run executed(String role, Map<String, Object> spec) throws Exception {
        doReturn(List.of(role)).when(directory).roles(any(), any());
        String id = create(role, spec);
        assertThat(execute(id)).isIn("RUNNING", "COMPLETED", "FAILED");
        return finished(id);
    }

    byte[] content(Run run, int part) throws Exception {
        try (InputStream in = files.open("tenant.a", run.files().get(part).storeRef())) {
            return in.readAllBytes();
        }
    }

    long storedFiles() {
        return jdbc.sql("SELECT count(*) FROM report_file").query(Long.class).single();
    }

    @Test
    void theFileHoldsTheRowsOfTheScopeWithLabelsAndNamesTheRoleMaySee() throws Exception {
        Run run = executed(DISTRICT, spec());
        assertThat(run.status()).isEqualTo("COMPLETED");
        assertThat(run.writtenRows()).isEqualTo(3);
        assertThat(run.workflowRunId()).isEqualTo("report__" + run.id());
        assertThat(run.files()).singleElement().satisfies(f -> {
            assertThat(f.fileName()).matches("Beneficiary_list_CTX-A_District_One_\\d{4}-\\d{2}-\\d{2}\\.csv");
            assertThat(f.rows()).isEqualTo(3);
        });
        String csv = new String(content(run, 0), StandardCharsets.UTF_8);
        assertThat(csv.lines()).hasSize(4);
        assertThat(csv.lines().findFirst().orElseThrow()).contains("District", "Name of child");
        assertThat(csv).contains("District One", "BEN-1", "BEN-2", "Synthetic Child Latest").doesNotContain("BND_DISTRICT_A1", "BEN-3");
        assertThat(execute(run.id().toString())).isEqualTo("COMPLETED");
    }

    @Test
    void personalDataIsMaskedInTheWrittenWorkbook() throws Exception {
        Run run = executed(NATIONAL, spec("format", "XLSX"));
        assertThat(run.status()).isEqualTo("COMPLETED");
        try (ReadableWorkbook book = new ReadableWorkbook(new ByteArrayInputStream(content(run, 0)))) {
            List<Row> rows = book.getFirstSheet().read();
            assertThat(rows).hasSize(6);
            int last = rows.getFirst().getCellCount() - 1;
            assertThat(rows.getFirst().getCellText(last)).isEqualTo("Name of child");
            assertThat(rows.stream().skip(1)).allSatisfy(row -> assertThat(row.getCellText(last)).isEqualTo("****"));
            assertThat(rows.toString()).doesNotContain("Synthetic Child");
        }
    }

    @Test
    void listedValuesReadAsWordsInTheFile() throws Exception {
        doReturn(Map.of("HCM_REPORT_VALUE_BENEFICIARY_REFUSED", "Refusé", "HCM_REPORT_VALUE_ADMINISTRATION_SUCCESS", "Administré"))
                .when(localization).labels(anyString(), any(), any());
        Run run = executed(DISTRICT, spec("sheets", List.of(Map.of("key", "data", "columns",
                List.of("boundary", "beneficiary_id", "cycle", "gender", "administration_status")))));
        assertThat(run.status()).isEqualTo("COMPLETED");
        assertThat(new String(content(run, 0), StandardCharsets.UTF_8)).contains("Refusé", "\"Administré, Visited\"", "Female", "Male")
                .doesNotContain("BENEFICIARY_REFUSED", "ADMINISTRATION_SUCCESS", "VISITED", "FEMALE");
    }

    @Test
    void flagsReadAsYesOrNoInTheFile() throws Exception {
        doReturn(Map.of("HCM_REPORT_VALUE_YES", "Sim", "HCM_REPORT_VALUE_NO", "Não")).when(localization).labels(anyString(), any(), any());
        assertThat(column("SMC_CHILDREN_TREATED", "Redose administered")).containsOnly("Não");
        assertThat(column("BENEFICIARY_COHORT", "Cycle n visited 2")).contains("Sim").isSubsetOf("Sim", "Não");
        assertThat(column("BENEFICIARY_COHORT", "Cycle n not administered 1")).containsOnly("Não");
        doReturn(TestScopes.of("tenant.a", "CTX-A", config.role(NATIONAL).orElseThrow(), "ITN", 2, "BND_PROVINCE_A1")).when(scopes).resolve(any(), any());
        assertThat(column("ITN_HOUSEHOLD_DELIVERY_STATUS", "Bednet delivered")).containsOnly("Sim");
    }

    @Test
    void thePreviewAndTheFileCountTheSameRowsForAFlagFilter() throws Exception {
        doReturn(TestScopes.of("tenant.a", "CTX-B", config.role(NATIONAL).orElseThrow(), "ITN", 1, "BND_COUNTRY_A")).when(scopes).resolve(any(), any());
        for (String status : List.of("DELIVERED", "NOT_DELIVERED")) {
            Map<String, Object> spec = spec("contextId", "CTX-B", "templateCode", "ITN_HOUSEHOLD_DELIVERY_STATUS", "sheets", List.of(),
                    "filters", Map.of("delivery_status", Map.of("values", List.of(status))));
            assertThat(body(call("_preview", OWNER, NATIONAL, Map.of("spec", spec))).at("/preview/estimate/rows").asInt()).as(status).isEqualTo(2);
            assertThat(executed(NATIONAL, spec).writtenRows()).as(status).isEqualTo(2);
        }
    }

    List<String> column(String template, String heading) throws Exception {
        Run run = executed(NATIONAL, spec("templateCode", template, "format", "XLSX", "sheets", List.of()));
        assertThat(run.failureCode()).isNull();
        try (ReadableWorkbook book = new ReadableWorkbook(new ByteArrayInputStream(content(run, 0)))) {
            List<Row> rows = book.getFirstSheet().read();
            int at = rows.getFirst().stream().map(cell -> cell.getText()).toList().indexOf(heading);
            assertThat(at).as(heading).isNotNegative();
            return rows.stream().skip(1).map(row -> row.getCellText(at)).toList();
        }
    }

    @Test
    void aSheetForEachListedValueIsNamedInWords() throws Exception {
        Run run = executed(DISTRICT, spec("format", "XLSX", "sheets", List.of(Map.of("key", "data", "splitBy", "gender",
                "columns", List.of("boundary", "beneficiary_id", "cycle", "gender")))));
        assertThat(run.status()).isEqualTo("COMPLETED");
        try (ReadableWorkbook book = new ReadableWorkbook(new ByteArrayInputStream(content(run, 0)))) {
            assertThat(book.getSheets().map(sheet -> sheet.getName())).containsExactlyInAnyOrder("Female", "Male");
        }
    }

    @Test
    void aReportWithDefaultFiltersRuns() throws Exception {
        Run run = executed(NATIONAL, spec("templateCode", "USER_PERFORMANCE", "filters", Map.of(), "sheets", List.of()));
        assertThat(run.failureCode()).isNull();
        assertThat(run.status()).isEqualTo("COMPLETED");
    }

    @Test
    void aScheduledReportRunsToItsFile() throws Exception {
        Map<String, Object> schedule = Map.of("spec", spec("templateCode", "USER_PERFORMANCE", "sheets", List.of()), "type", "NOW",
                "parameters", Map.of(), "timezone", "UTC", "recipients", List.of(OWNER), "channels", List.of("IN_APP"));
        String id = json.readTree(mvc.perform(post("/report-service/v1/schedules/_create").contentType(MediaType.APPLICATION_JSON)
                        .content(json.writeValueAsString(Map.of("RequestInfo", info(OWNER, DISTRICT),
                                "idempotencyKey", "key-" + UUID.randomUUID(), "schedule", schedule))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).at("/schedule/id").asString();
        mvc.perform(post("/report-service-internal/v1/internal/schedules/_dispatch").header("Authorization", "Bearer " + credential)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("RequestInfo", Map.of("apiId", "test-dag"),
                        "dueBefore", Instant.now().plusSeconds(1).toString(), "limit", 1000)))).andExpect(status().isOk());
        String runId = jdbc.sql("SELECT id FROM report_run WHERE schedule_id = :id").param("id", UUID.fromString(id))
                .query(String.class).single();
        execute(runId);
        Run run = finished(runId);
        assertThat(run.failureCode()).isNull();
        assertThat(run.status()).isEqualTo("COMPLETED");
        assertThat(run.files()).hasSize(1);
        assertThat(run.summary()).isNotNull();
    }

    @Test
    void aPdfRunStoresAReadablePdf() throws Exception {
        Run run = executed(NATIONAL, spec("templateCode", "STOCK_RECONCILIATION", "sheets", List.of(), "format", "PDF"));
        assertThat(run.status()).isEqualTo("COMPLETED");
        assertThat(run.files()).singleElement().satisfies(f -> {
            assertThat(f.fileName()).endsWith(".pdf");
            assertThat(f.contentType()).isEqualTo("application/pdf");
        });
        try (PdfReader pdf = new PdfReader(content(run, 0))) {
            assertThat(new PdfTextExtractor(pdf).getTextFromPage(1).replaceAll("\\s", "")).contains("Inhand").doesNotContain("HCM_REPORT_");
        }
    }

    @Test
    void aPdfAndItsNameSayWhatTheReportCovers() throws Exception {
        doReturn(TestScopes.named("Synthetic: campaign / 1", TestScopes.of("tenant.a", "CTX-A", config.role(NATIONAL).orElseThrow(),
                "ITN", 2, "BND_PROVINCE_A1"))).when(scopes).resolve(any(), any());
        doReturn(Map.of("BND_PROVINCE_A1", "Province One")).when(localization).labels(anyString(), any(), any());
        Run run = executed(NATIONAL, spec("templateCode", "ITN_DISTRIBUTION_COVERAGE_BY_SITE", "format", "PDF", "timezone", "Africa/Maputo",
                "filters", Map.of("date_range", Map.of("from", "2026-03-01", "to", "2026-04-30")),
                "sheets", List.of(Map.of("key", "bednet_aggregation_results", "columns",
                        List.of("boundary", "household_distributed", "pct_household_distributed"),
                        "rowFilter", Map.of("column", "pct_household_distributed", "op", "GE", "value", 50)))));
        assertThat(run.failureCode()).isNull();
        String day = run.createdAt().atZone(java.time.ZoneId.of("Africa/Maputo")).toLocalDate().toString();
        assertThat(run.files().getFirst().fileName()).endsWith("_Synthetic_campaign_1_Province_One_" + day + ".pdf").doesNotContain("CTX-A", "ITN_");
        try (PdfReader pdf = new PdfReader(content(run, 0))) {
            assertThat(new PdfTextExtractor(pdf).getTextFromPage(1).replaceAll("\\s+", " ")).contains("Campaign: Synthetic: campaign / 1",
                    "Boundary: Province One", "Date range: 2026-03-01 – 2026-04-30", "Pct household distributed ≥ 50", "Created time: " + day, "(Africa/Maputo)");
        }
        assertThat(summary(run, NATIONAL).at("/text").asString()).contains(" Period: 2026-03-01 to 2026-04-30 (61 days). Areas (1): Province One.");
    }

    @Test
    void theSummarySaysTheWholeCampaignWithItsDatesWhenTheRangeIsMissingOrSpansIt() throws Exception {
        doReturn(TestScopes.of("tenant.a", "CTX-A", config.role(NATIONAL).orElseThrow(), 2, java.time.LocalDate.of(2026, 3, 1),
                java.time.LocalDate.of(2026, 4, 30), "BND_PROVINCE_A1")).when(scopes).resolve(any(), any());
        doReturn(Map.of("BND_PROVINCE_A1", "Province One")).when(localization).labels(anyString(), any(), any());
        List<Map<String, Object>> sheets = List.of(Map.of("key", "bednet_aggregation_results", "columns",
                List.of("boundary", "household_distributed", "household_registered", "pct_household_distributed")));
        String whole = " Period: the whole campaign, 2026-03-01 to 2026-04-30 (61 days). Areas (1): Province One.";
        Run open = executed(NATIONAL, spec("templateCode", "ITN_DISTRIBUTION_COVERAGE_BY_SITE", "sheets", sheets));
        assertThat(open.failureCode()).isNull();
        assertThat(summary(open, NATIONAL).at("/text").asString()).contains(whole);
        Run spanning = executed(NATIONAL, spec("templateCode", "ITN_DISTRIBUTION_COVERAGE_BY_SITE", "sheets", sheets,
                "filters", Map.of("date_range", Map.of("from", "2026-03-01", "to", "2026-04-30"))));
        assertThat(spanning.failureCode()).isNull();
        assertThat(summary(spanning, NATIONAL).at("/text").asString()).contains(whole);
    }

    @Test
    void aFileNameUsesTheLanguageOfTheReportAndLeavesOutAnAreaWithNoName() throws Exception {
        doReturn(Map.of("HCM_REPORT_BENEFICIARY_LIST_TITLE", "Lista de beneficiários")).when(localization).labels(anyString(), any(), any());
        assertThat(executed(DISTRICT, spec()).files().getFirst().fileName())
                .matches("Lista_de_beneficiários_CTX-A_\\d{4}-\\d{2}-\\d{2}\\.csv");
        Run split = executed(NATIONAL, spec("sheets", List.of(Map.of("key", "data", "columns", List.of("boundary", "cycle"), "splitBy", "boundary"))));
        assertThat(split.failureCode()).isNull();
        List<String> names = new java.util.ArrayList<>();
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(content(split, 0)))) {
            for (ZipEntry entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                names.add(entry.getName());
            }
        }
        assertThat(names).hasSizeGreaterThan(1).allSatisfy(name -> assertThat(name).startsWith("Lista_de_beneficiários_").doesNotContain("BND_"));
    }

    @Test
    void aSplitCsvIsZipped() throws Exception {
        Run run = executed(NATIONAL, spec("filters", Map.of(), "sheets", List.of(Map.of("key", "data",
                "columns", List.of("boundary", "cycle"), "splitBy", "cycle"))));
        assertThat(run.status()).isEqualTo("COMPLETED");
        assertThat(run.files()).singleElement().satisfies(f -> {
            assertThat(f.contentType()).isEqualTo("application/zip");
            assertThat(f.rows()).isEqualTo(5);
        });
        List<String> names = new java.util.ArrayList<>();
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(content(run, 0)))) {
            for (ZipEntry entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
                names.add(entry.getName());
            }
        }
        assertThat(names).hasSize(2).allMatch(name -> name.endsWith(".csv"));
    }

    @Test
    void anOwnerWhoseAccessChangedGetsNoFile() throws Exception {
        String moved = create(DISTRICT, spec());
        doReturn(List.of(NATIONAL)).when(directory).roles(any(), any());
        execute(moved);
        assertThat(finished(moved).failureCode()).isEqualTo("OUT_OF_SCOPE");
        String gone = create(DISTRICT, spec());
        doReturn(List.of()).when(directory).roles(any(), any());
        execute(gone);
        Run run = finished(gone);
        assertThat(run.status()).isEqualTo("FAILED");
        assertThat(run.failureCode()).isEqualTo("SCOPE_DENIED");
        assertThat(run.retryable()).isFalse();
        assertThat(run.files()).isEmpty();
    }

    @Test
    void aStoreThatIsDownForAMomentIsTriedAgainAndOneThatStaysDownFailsTheRun() throws Exception {
        ReportException down = new ReportException(ErrorCode.ANALYTICS_UNAVAILABLE, "Report data is not available right now.", "Test", Map.of());
        String once = create(DISTRICT, spec());
        doThrow(down).doCallRealMethod().when(store).stream(any(), any(), any(), any());
        execute(once);
        assertThat(finished(once).status()).isEqualTo("COMPLETED");
        String always = create(DISTRICT, spec());
        doThrow(down).when(store).stream(any(), any(), any(), any());
        execute(always);
        Run run = finished(always);
        assertThat(run.failureCode()).isEqualTo("ANALYTICS_UNAVAILABLE");
        assertThat(run.retryable()).isTrue();
        assertThat(run.failureReason()).isEqualTo("Report data is not available right now.");
    }

    @Test
    void aCompletedRunRefreshesTheInsightsOfItsCampaignAndAFailedOneDoesNot() throws Exception {
        doThrow(new IllegalStateException("down")).when(insights).refresh(any(), any(), any());
        assertThat(executed(DISTRICT, spec()).status()).isEqualTo("COMPLETED");
        verify(insights, timeout(5000)).refresh("tenant.a", "CTX-A", null);

        clearInvocations(insights);
        doReturn(List.of()).when(directory).roles(any(), any());
        String denied = create(DISTRICT, spec());
        execute(denied);
        assertThat(finished(denied).status()).isEqualTo("FAILED");
        verify(insights, after(500).never()).refresh(any(), any(), any());
    }

    @Test
    void aFailedUploadLeavesNoFile() throws Exception {
        long before = storedFiles();
        doThrow(new ReportException(ErrorCode.FILESTORE_UNAVAILABLE, "File store unavailable", "Test", Map.of()))
                .when(files).put(any(), any(), any(), any());
        Run run = executed(DISTRICT, spec());
        assertThat(run.failureCode()).isEqualTo("FILESTORE_UNAVAILABLE");
        assertThat(run.files()).isEmpty();
        assertThat(storedFiles()).isEqualTo(before);
    }

    @Test
    void aCancelDuringTheUploadRemovesTheStoredFile() throws Exception {
        long before = storedFiles();
        CountDownLatch uploading = new CountDownLatch(1);
        CountDownLatch cancelled = new CountDownLatch(1);
        doAnswer(call -> {
            Object reference = call.callRealMethod();
            uploading.countDown();
            assertThat(cancelled.await(20, TimeUnit.SECONDS)).isTrue();
            return reference;
        }).when(files).put(any(), any(), any(), any());
        String id = create(DISTRICT, spec());
        execute(id);
        assertThat(uploading.await(20, TimeUnit.SECONDS)).isTrue();
        assertThat(execute(id)).isEqualTo("RUNNING");
        assertThat(runs.requestCancel(UUID.fromString(id), "tenant.a", java.time.Instant.now())).isTrue();
        cancelled.countDown();
        assertThat(finished(id).status()).isEqualTo("CANCELLED");
        verify(files).delete(any(), any());
        assertThat(storedFiles()).isEqualTo(before);
    }

    JsonNode summary(Run run, String role) throws Exception {
        return body(call("_get", OWNER, role, Map.of("tenantId", "tenant.a", "id", run.id().toString())).andExpect(status().isOk())).at("/run/summary");
    }

    @Test
    void aCompletedRunCarriesASummaryOfItsOwnFigures() throws Exception {
        List<String> stages = new java.util.concurrent.CopyOnWriteArrayList<>();
        doAnswer(call -> {
            stages.add(call.getArgument(3));
            return call.callRealMethod();
        }).when(runs).setStage(any(), any(), any(), any());
        JsonNode list = summary(executed(DISTRICT, spec()), DISTRICT);
        assertThat(list.at("/text").asString()).isEqualTo("Rows in the report: 3. Period: the whole campaign. Areas (1): District One.");
        assertThat(list.at("/source").asString()).isEqualTo("TEMPLATE");
        assertThat(stages).containsExactly("QUERYING", "WRITING", "UPLOADING", "SUMMARISING");

        Run stock = executed(NATIONAL, spec("templateCode", "STOCK_RECONCILIATION", "sheets", List.of()));
        String text = summary(stock, NATIONAL).at("/text").asString();
        long negative = new String(content(stock, 0), StandardCharsets.UTF_8).lines().skip(1)
                .filter(line -> line.substring(line.lastIndexOf(',') + 1).startsWith("-")).count();
        assertThat(negative).isPositive();
        assertThat(text).isEqualTo("Rows in the report: " + stock.writtenRows() + ". Period: the whole campaign. Areas (1): BND_COUNTRY_A."
                + " Rows with In hand below 0: "
                + negative + " of " + stock.writtenRows() + ".");
    }

    @Test
    void aSecondTryCountsItsFiguresFromTheStart() throws Exception {
        AtomicBoolean broken = new AtomicBoolean();
        doAnswer(call -> {
            Object read = call.callRealMethod();
            if (call.getArgument(1, String.class).contains("part_limit") && broken.compareAndSet(false, true)) {
                throw new ReportException(ErrorCode.ANALYTICS_UNAVAILABLE, "Report data is not available right now.", "Test", Map.of());
            }
            return read;
        }).when(store).stream(any(), any(), any(), any());
        Run run = executed(NATIONAL, spec("templateCode", "STOCK_RECONCILIATION", "sheets", List.of()));
        assertThat(broken).isTrue();
        assertThat(run.status()).isEqualTo("COMPLETED");
        assertThat(summary(run, NATIONAL).at("/text").asString()).isEqualTo("Rows in the report: " + run.writtenRows()
                + ". Period: the whole campaign. Areas (1): BND_COUNTRY_A. Rows with In hand below 0: 1 of " + run.writtenRows() + ".");
    }

    @Test
    void theSummaryOfACoverageReportMatchesTheTotalsOfItsFile() throws Exception {
        doReturn(TestScopes.of("tenant.a", "CTX-A", config.role(NATIONAL).orElseThrow(), "ITN", 2, "BND_PROVINCE_A1"))
                .when(scopes).resolve(any(), any());
        doReturn(Map.of("BND_DISTRICT_A1", "District One", "BND_DISTRICT_A2", "District Two",
                "HCM_REPORT_COLUMN_PCT_HOUSEHOLD_DISTRIBUTED", "Households reached")).when(localization).labels(anyString(), any(), any());
        Run run = executed(NATIONAL, spec("templateCode", "ITN_DISTRIBUTION_COVERAGE_BY_SITE",
                "sheets", List.of(Map.of("key", "bednet_aggregation_results", "columns",
                        List.of("boundary", "household_distributed", "household_registered", "pct_household_distributed")))));
        assertThat(new String(content(run, 0), StandardCharsets.UTF_8).lines().skip(1))
                .satisfiesExactlyInAnyOrder(line -> assertThat(line).contains("District One,1,1,100"),
                        line -> assertThat(line).contains("District Two,2,1,200"));
        assertThat(summary(run, NATIONAL).at("/text").asString()).isEqualTo("Rows in the report: 2. Period: the whole campaign. Areas (1): BND_PROVINCE_A1. Households reached is 150.00% overall. "
                + "Rows with Households reached below 80.00%: 0 of 2. Lowest is District One at 100.00%. Highest is District Two at 200.00%.");
    }
}
