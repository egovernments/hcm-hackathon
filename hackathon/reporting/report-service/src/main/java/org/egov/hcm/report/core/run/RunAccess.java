package org.egov.hcm.report.core.run;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.egov.hcm.report.core.config.RoleAccess;
import org.egov.hcm.report.core.scope.Identity;
import org.egov.hcm.report.core.scope.ResolvedScope;
import org.egov.hcm.report.core.scope.ScopeResolver;
import org.egov.hcm.report.core.spec.ResolvedSpec;
import org.egov.hcm.report.core.spec.SpecResolver;
import org.egov.hcm.report.error.ReportException;
import org.egov.hcm.report.model.ErrorCode;
import org.egov.hcm.report.model.ReportSpec;
import org.egov.hcm.report.port.ConfigPort;
import org.egov.hcm.report.port.UserDirectoryPort;
import org.egov.hcm.report.store.RunRepository;
import org.egov.hcm.report.store.RunRepository.Run;
import org.egov.hcm.report.store.ShareRepository;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

@Component
public class RunAccess {

    private static final Set<ErrorCode> NOT_COVERED = Set.of(ErrorCode.SCOPE_DENIED, ErrorCode.OUT_OF_SCOPE,
            ErrorCode.FEATURE_NOT_ALLOWED, ErrorCode.INVALID_SPEC, ErrorCode.INVALID_REQUEST, ErrorCode.NOT_FOUND);

    public record Subject(String tenantId, String contextId, String roleCode, String scopeKey, ReportSpec spec) {
    }

    public record Seen(Run run, boolean shared) {
    }

    private final RunRepository runs;
    private final ShareRepository shares;
    private final ScopeResolver scopes;
    private final SpecResolver specs;
    private final ConfigPort config;
    private final UserDirectoryPort directory;
    private final JsonMapper json;

    public RunAccess(RunRepository runs, ShareRepository shares, ScopeResolver scopes, SpecResolver specs, ConfigPort config,
            UserDirectoryPort directory, JsonMapper json) {
        this.runs = runs;
        this.shares = shares;
        this.scopes = scopes;
        this.specs = specs;
        this.config = config;
        this.directory = directory;
        this.json = json;
    }

    public Optional<Seen> find(UUID runId, ResolvedScope scope) {
        UUID caller = UUID.fromString(scope.userUuid());
        Optional<Run> visible = runs.findVisible(runId, scope.tenantId(), scope.contextId(), caller, scope.scopeKey(),
                scope.role().historyVisibility());
        if (visible.isPresent()) {
            return visible.map(run -> new Seen(run, false));
        }
        return runs.findForExecution(runId, scope.tenantId())
                .filter(run -> shares.sharedWith(scope.tenantId(), runId, caller) && covers(scope, subject(run)))
                .map(run -> new Seen(run, true));
    }

    public boolean covers(String tenantId, UUID user, Run run) {
        return covers(tenantId, user, subject(run));
    }

    public boolean covers(ResolvedScope scope, Run run) {
        return covers(scope, subject(run));
    }

    public boolean covers(String tenantId, UUID user, Subject run) {
        List<String> roles = directory.roles(tenantId, user.toString());
        if (roles.isEmpty()) {
            return false;
        }
        try {
            return covers(scopes.resolve(new Identity(user.toString(), tenantId, roles), run.contextId()), run);
        } catch (ReportException e) {
            return refused(e);
        }
    }

    private Subject subject(Run run) {
        return new Subject(run.tenantId(), run.contextId(), run.roleCode(), run.scopeKey(), json.treeToValue(run.spec(), ReportSpec.class));
    }

    private boolean covers(ResolvedScope scope, Subject run) {
        if (!scope.tenantId().equals(run.tenantId()) || !scope.contextId().equals(run.contextId())) {
            return false;
        }
        ReportSpec spec = run.spec();
        List<String> codes = spec.getBoundaryCodes() == null || spec.getBoundaryCodes().isEmpty()
                ? ownerCodes(run.scopeKey()) : spec.getBoundaryCodes();
        if (codes.isEmpty()) {
            return false;
        }
        try {
            ResolvedSpec resolved = specs.resolve(spec, scopes.narrow(scope, codes));
            return Boolean.TRUE.equals(scope.role().personalData()) || !madeWithPersonalData(run, resolved);
        } catch (ReportException e) {
            return refused(e);
        }
    }

    private boolean madeWithPersonalData(Subject run, ResolvedSpec spec) {
        return config.role(run.roleCode()).map(RoleAccess::personalData).orElse(true) && spec.sheets().stream()
                .flatMap(sheet -> sheet.columns().stream()).anyMatch(column -> column.definition().personalData() != null);
    }

    private static List<String> ownerCodes(String scopeKey) {
        String[] parts = scopeKey.split("\\|", 4);
        return parts.length < 4 || parts[3].isBlank() ? List.of() : List.of(parts[3].split(","));
    }

    private static boolean refused(ReportException e) {
        if (NOT_COVERED.contains(e.code())) {
            return false;
        }
        throw e;
    }
}
