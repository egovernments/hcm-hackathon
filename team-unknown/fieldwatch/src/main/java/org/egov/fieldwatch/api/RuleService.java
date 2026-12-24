package org.egov.fieldwatch.api;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.locks.ReentrantLock;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleRunner;
import org.egov.fieldwatch.checks.RuleValidator;
import org.egov.fieldwatch.checks.RuleVersion;
import org.egov.fieldwatch.checks.RuleVersion.ProposedBy;
import org.egov.fieldwatch.checks.RuleVersion.Status;
import org.egov.fieldwatch.checks.RunContext;
import org.egov.fieldwatch.engine.CampaignDates;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.HcmDatabase;
import org.egov.fieldwatch.store.DemoTeam;
import org.egov.fieldwatch.store.RuleStore;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * How a rule gets better: anyone allowed to may save a draft, also the AI layer, and only a person makes it run.
 * Nothing is deleted, and a flag that somebody opened is never changed by a new version.
 * While the campaign runs, nobody changes a rule, so every worker is judged by the same ones from the first day to the last.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RuleService {
    /** What a person can do with a version. */
    public enum Decision { ACTIVATE, PAUSE, REJECT }

    /**
     * The campaign day with this rule, against the version that runs now.
     *
     * @param confirmedThatWouldBeLost flags a supervisor confirmed that this rule would not raise
     * @param dismissedThatWouldGo     flags a supervisor dismissed that this rule would not raise
     */
    public record Preview(int flagsNow, int flagsWithThisRule, int noLongerFlagged, int newlyFlagged, long confirmedThatWouldBeLost,
                          long dismissedThatWouldGo) {}

    private final RuleStore store;
    private final RuleRunner runner;
    private final RuleValidator validator;
    private final CampaignDay day;
    private final CampaignDates dates;
    private final DemoTeam team;
    private final JdbcClient db;
    /** A preview may read HCM's database, which all teams share. */
    private final ReentrantLock onePreview = new ReentrantLock();

    /**
     * Without a status, the version of each rule that this campaign runs or has switched off. With history, every version it sees.
     * A rule that is on or off in this campaign is shown once, as this campaign has it, even when the default is different.
     */
    public List<RuleVersion> search(Set<String> ids, Set<Status> status, boolean history) {
        List<RuleVersion> current = store.currentAll();
        Set<String> currentKeys = current.stream().map(v -> v.rule().id() + "@" + v.rule().version()).collect(Collectors.toSet());
        List<RuleVersion> found = status.isEmpty() && !history ? current : store.all();
        return found.stream().filter(v -> ids.isEmpty() || ids.contains(v.rule().id()))
                .filter(v -> !v.status().isCurrent() || currentKeys.contains(v.rule().id() + "@" + v.rule().version()) || history && status.isEmpty())
                .filter(v -> status.isEmpty() || status.contains(v.status())).toList();
    }

    /** Saves a new version that does not run yet. The AI layer calls this with ProposedBy.AI, also while the campaign runs: that draft waits. */
    @Transactional
    public RuleVersion draft(Rule rule, Integer basedOn, String reason, String user, ProposedBy proposedBy) {
        if (proposedBy == ProposedBy.PERSON) notWhileTheCampaignRuns();
        if (reason == null || reason.isBlank()) throw new ApiException(400, "MISSING_FIELD", "Say why the rule should change.", "Rule.reason");
        validate(rule);
        store.lock(rule.id());
        Rule current = store.current(rule.id()).map(RuleVersion::rule).orElse(null);
        if (current != null) {
            if (basedOn == null) throw new ApiException(400, "MISSING_FIELD", "Say which version this change is based on.", "Rule.basedOnVersion");
            notOutdated(basedOn, current);
            if (!current.signal().equals(rule.signal())) {
                throw new ApiException(400, "INVALID_RULE", "A rule keeps its signal. Save a new rule with its own id to measure something else.", "Rule.signal");
            }
        }
        if (basedOn != null && store.find(rule.id(), basedOn).isEmpty()) throw notFound();
        RuleVersion saved = store.addDraft(RuleVersion.builder().rule(rule).proposedBy(proposedBy).basedOn(basedOn).reason(reason).createdBy(user).build());
        log.info("{} version {} saved as a draft", saved.rule().id(), saved.rule().version());
        return saved;
    }

    @Transactional
    public RuleVersion decide(String id, int number, Decision decision, String note, String user) {
        notWhileTheCampaignRuns();
        if (note == null || note.isBlank()) throw new ApiException(400, "MISSING_FIELD", "Say why.", "workflow.comments");
        store.lock(id);
        RuleVersion version = seenHere(store.find(id, number).orElseThrow(RuleService::notFound));
        Set<Status> from = switch (decision) {
            case ACTIVATE -> Set.of(Status.DRAFT, Status.PAUSED);
            case PAUSE -> Set.of(Status.ACTIVE);
            case REJECT -> Set.of(Status.DRAFT);
        };
        if (decision == Decision.REJECT && !store.isThisCampaigns(id, number)) {
            throw new ApiException(400, "MOVE_NOT_ALLOWED", "Only a draft of this campaign can be rejected.", "workflow.action");
        }
        if (!from.contains(version.status())) {
            throw new ApiException(400, "MOVE_NOT_ALLOWED", decision + " is not possible from " + version.status() + ".", "workflow.action");
        }
        if (decision == Decision.ACTIVATE) {
            validate(version.rule());
            int basedOn = version.basedOn() == null ? 0 : version.basedOn();
            if (version.status() == Status.DRAFT) store.current(id).ifPresent(c -> notOutdated(basedOn, c.rule()));
        }
        RuleVersion decided = store.decide(version, switch (decision) {
            case ACTIVATE -> Status.ACTIVE;
            case PAUSE -> Status.PAUSED;
            case REJECT -> Status.REJECTED;
        }, user, note);
        log.info("{} version {} is now {}", id, number, decided.status());
        return decided;
    }

    /**
     * A version of the defaults or the state that runs or is switched off there, while this campaign runs another version of the rule,
     * counts as replaced here. So nobody can pause or switch on a version that this campaign does not use.
     */
    private RuleVersion seenHere(RuleVersion version) {
        if (!version.status().isCurrent()) return version;
        boolean used = store.current(version.rule().id()).map(c -> c.rule().version() == version.rule().version()).orElse(false);
        return used ? version : version.toBuilder().status(Status.REPLACED).build();
    }

    /** Runs the rule on the loaded campaign day and saves nothing. */
    public Preview preview(Rule rule) {
        validate(rule);
        if (!day.isLoaded()) throw new ApiException(503, "NOT_READY", "The campaign day is still loading. Try again in a minute.");
        if (!onePreview.tryLock()) throw new ApiException(503, "BUSY", "Another preview is running. Try again in a minute.");
        try {
            RunContext context = day.context(day.dataTime());
            Set<String> with = fingerprints(rule, context);
            Set<String> now = store.current(rule.id()).filter(v -> v.status() == Status.ACTIVE).map(v -> fingerprints(v.rule(), context)).orElse(Set.of());
            List<String> gone = now.stream().filter(f -> !with.contains(f)).toList();
            Map<String, Long> decided = db.sql("""
                    SELECT CASE status WHEN 'DISMISSED' THEN 'DISMISSED' ELSE 'CONFIRMED' END AS outcome, count(*) FROM flag
                    WHERE fingerprint = ANY (?) AND status IN ('VALIDATED','ACTION','CLOSED','DISMISSED') GROUP BY 1""")
                    .param(gone.toArray(String[]::new)).query((rs, n) -> Map.entry(rs.getString(1), rs.getLong(2))).list().stream()
                    .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
            return new Preview(now.size(), with.size(), gone.size(), (int) with.stream().filter(f -> !now.contains(f)).count(),
                    decided.getOrDefault("CONFIRMED", 0L), decided.getOrDefault("DISMISSED", 0L));
        } catch (HcmDatabase.RestingException | DataAccessException e) {
            log.warn("Preview of {} failed: {}", rule.id(), NestedExceptionUtils.getMostSpecificCause(e).getMessage());
            throw new ApiException(503, "BUSY", "A database did not answer in time. Try again in a minute.");
        } finally {
            onePreview.unlock();
        }
    }

    /** By the campaign clock, so a replayed day counts as the day it shows. */
    private void notWhileTheCampaignRuns() {
        CampaignDates.Dates campaign = dates.find()
                .orElseThrow(() -> new ApiException(503, "NOT_READY", "The dates of the campaign could not be read from HCM. Try again in a minute."));
        if (campaign.include(day.now())) {
            throw new ApiException(400, "CAMPAIGN_RUNNING", "The campaign is running. Its rules can change again after it ends.");
        }
    }

    private Set<String> fingerprints(Rule rule, RunContext context) {
        return team.only(runner.run(rule, context)).stream().map(Finding::fingerprint).collect(Collectors.toSet());
    }

    private void validate(Rule rule) {
        List<String> problems = validator.problems(rule);
        if (!problems.isEmpty()) throw new ApiException(400, "INVALID_RULE", String.join(". ", problems) + ".", "Rule");
    }

    /** Refused when somebody made a newer version run in the meantime, so nobody undoes a colleague's change without knowing. */
    private static void notOutdated(int basedOn, Rule current) {
        if (basedOn < current.version()) {
            throw new ApiException(409, "CHANGED", "Version " + current.version() + " of this rule is in use now. Start again from that one.", "Rule.basedOnVersion");
        }
    }

    private static ApiException notFound() {
        return new ApiException(404, "NOT_FOUND", "This version of the rule does not exist.", "Rule.version");
    }
}
