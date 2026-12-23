package org.egov.hcm.report.core.run;

import java.io.InputStream;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.egov.hcm.report.core.audit.Audit;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.AuditAction;
import org.egov.hcm.report.model.AuditEvent.ObjectTypeEnum;
import org.egov.hcm.report.model.AuditEvent.OutcomeEnum;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.FileStorePort;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.Run;
import org.egov.hcm.report.store.RunRepository.StoredFile;
import org.springframework.stereotype.Component;

@Component
public class Downloads {

    private static final String COMPLETED = "COMPLETED";

    public record Link(StoredFile file, String token, Instant expiresAt) {
    }

    public record Content(StoredFile file, InputStream stream) {
    }

    private record Access(ResolvedScope scope, Run run) {
    }

    private final RunRepository runs;
    private final ScopeResolver scopes;
    private final Audit audit;
    private final FileStorePort files;
    private final ConfigPort config;
    private final DownloadLinks links;
    private final UserDirectoryPort directory;
    private final RunAccess visibility;

    public Downloads(RunRepository runs, ScopeResolver scopes, Audit audit, FileStorePort files, ConfigPort config,
            DownloadLinks links, UserDirectoryPort directory, RunAccess visibility) {
        this.runs = runs;
        this.scopes = scopes;
        this.audit = audit;
        this.files = files;
        this.config = config;
        this.links = links;
        this.directory = directory;
        this.visibility = visibility;
    }

    public List<Link> links(Identity identity, UUID runId, Integer part) {
        Access access = access(identity, runId);
        List<StoredFile> parts = parts(access.run(), part);
        ResolvedScope scope = access.scope();
        Instant expiresAt = Instant.now().plus(config.limits().downloadLinkLifetime()).truncatedTo(ChronoUnit.SECONDS);
        List<Link> made = parts.stream().map(file -> new Link(file, links.sign(new DownloadLinks.Target(scope.tenantId(),
                runId, file.part(), UUID.fromString(scope.userUuid()), expiresAt)), expiresAt)).toList();
        audit.record(scope, AuditAction.REPORT_DOWNLOADED, ObjectTypeEnum.REPORT_RUN, runId.toString(),
                OutcomeEnum.SUCCESS, null, List.of(), Map.of("parts", parts.stream().map(StoredFile::part).toList()));
        return made;
    }

    public Content open(String token) {
        DownloadLinks.Target target = links.verify(token, Instant.now()).orElseThrow(Downloads::notFound);
        StoredFile file;
        try {
            Access access = access(new Identity(target.user().toString(), target.tenantId(),
                    directory.roles(target.tenantId(), target.user().toString())),
                    target.runId());
            file = parts(access.run(), target.part()).getFirst();
        } catch (ReportException e) {
            throw e.code() == ErrorCode.OUT_OF_SCOPE ? notFound() : e;
        }
        try {
            return new Content(file, files.open(target.tenantId(), file.storeRef()));
        } catch (ReportException e) {
            throw e.code() == ErrorCode.NOT_FOUND ? expired(target.runId()) : e;
        }
    }

    private Access access(Identity identity, UUID runId) {
        Run stored = runs.findForExecution(runId, identity.tenantId()).orElseThrow(Downloads::notFound);
        ResolvedScope scope;
        try {
            scope = scopes.resolve(identity, stored.contextId());
        } catch (ReportException e) {
            throw e.code() == ErrorCode.SCOPE_DENIED ? notFound() : e;
        }
        RunAccess.Seen seen = visibility.find(runId, scope).orElseThrow(Downloads::notFound);
        Run run = seen.run();
        if (!seen.shared() && !run.scopeKey().equals(scope.scopeKey())) {
            audit.record(scope, AuditAction.SCOPE_REFUSED, ObjectTypeEnum.REPORT_RUN, runId.toString(),
                    OutcomeEnum.REFUSED, ErrorCode.OUT_OF_SCOPE, List.of(), Map.of());
            throw new ReportException(ErrorCode.OUT_OF_SCOPE, "This report was made with access you no longer have.",
                    "Generate the report again for your current areas.", Map.of("contextId", scope.contextId()));
        }
        return new Access(scope, run);
    }

    private static List<StoredFile> parts(Run run, Integer part) {
        if (!COMPLETED.equals(run.status())) {
            throw new ReportException(ErrorCode.RUN_NOT_READY, "The report is not ready.",
                    "Files are available when the run is COMPLETED.", Map.of("status", run.status()));
        }
        if (run.files().isEmpty()) {
            throw expired(run.id());
        }
        List<StoredFile> parts = run.files().stream().filter(file -> part == null || file.part() == part).toList();
        if (parts.isEmpty()) {
            throw notFound();
        }
        return parts;
    }

    private static ReportException notFound() {
        return new ReportException(ErrorCode.NOT_FOUND, "Not found.", "The object does not exist or you may not see it.",
                Map.of());
    }

    private static ReportException expired(UUID runId) {
        return new ReportException(ErrorCode.FILE_EXPIRED, "The files of this report are no longer available.",
                "Generate the report again.", Map.of("runId", runId.toString()));
    }
}
