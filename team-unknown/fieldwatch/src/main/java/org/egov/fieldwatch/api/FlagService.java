package org.egov.fieldwatch.api;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.egov.fieldwatch.auth.Viewer;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.checks.Peers;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Rules for reading and changing a flag. Each change and its audit row are saved together. */
@Service
public class FlagService {
    private static final Set<String> STATUSES = Set.of("NEW", "IN_REVIEW", "VALIDATED", "ACTION", "CLOSED", "DISMISSED");
    private static final Set<String> SEVERITIES = Set.of("high", "medium", "low");

    private final FlagRepository flags;
    private final CampaignDay day;
    private final ZoneId zone;

    FlagService(FlagRepository flags, CampaignDay day, FieldWatchProperties properties) {
        this.flags = flags;
        this.day = day;
        this.zone = properties.timezone();
    }

    /** The most urgent flags first, inside the viewer's areas. suggested: in the order the AI agent suggests, when it is connected. */
    public Dto.FlagPage search(FlagFilter filter, boolean suggested, int limit, long offset, Viewer viewer) {
        if (!STATUSES.containsAll(filter.status())) throw invalid("Unknown status.", "status");
        if (!SEVERITIES.containsAll(filter.severity())) throw invalid("Unknown severity.", "severity");
        if (filter.area() != null && !filter.area().endsWith("/")) throw invalid("An area ends with a slash.", "area");
        if (limit < 1 || limit > 200) throw invalid("Limit is 1 to 200.", "limit");
        if (offset < 0) throw invalid("Use the cursor from the last page.", "cursor");
        return flags.search(filter, suggested, limit, offset, viewer);
    }

    public Dto.Summary summary(Viewer viewer) {
        return flags.summary(viewer);
    }

    public Dto.Flag get(long id, Viewer viewer) {
        return flags.find(id, viewer).orElseThrow(FlagService::notFound);
    }

    @Transactional
    public Dto.Flag transition(long id, Dto.TransitionRequest request, Viewer viewer) {
        return transition(id, request, viewer, null);
    }

    /** caseId: the case this step was decided for, or null. It only shows in the history. */
    @Transactional
    public Dto.Flag transition(long id, Dto.TransitionRequest request, Viewer viewer, Long caseId) {
        FlagRepository.Current flag = editable(id, request.rowVersion(), viewer);
        Move move = request.action();
        if (!move.from.contains(flag.status())) {
            throw new ApiException(422, "MOVE_NOT_ALLOWED", move + " is not possible from " + flag.status() + ".");
        }
        ObjectNode changes = request.context() == null ? JsonNodeFactory.instance.objectNode() : request.context();
        checkContext(changes, viewer);
        ObjectNode context = ContextRules.merge(flag.context(), changes);

        List<String> missing = new ArrayList<>();
        if (move.requiredContext != null && context.path(move.requiredContext).asText().isBlank()) {
            missing.add("context." + move.requiredContext);
        }
        if (move == Move.DISMISS && request.reasonCode() == null) missing.add("reason_code");
        if (!missing.isEmpty()) {
            throw new ApiException(422, "MISSING_FIELD", "Fill in the missing fields first.", missing.toArray(String[]::new));
        }
        flags.saveMove(id, context, move.to);
        flags.audit(id, viewer.userId(), move.name(), flag.status(), move.to,
                request.reasonCode() == null ? null : request.reasonCode().name(), request.note(), changes, day.now(), caseId);
        return get(id, viewer);
    }

    @Transactional
    public Dto.Flag updateContext(long id, Dto.ContextRequest request, Viewer viewer) {
        FlagRepository.Current flag = editable(id, request.rowVersion(), viewer);
        checkContext(request.context(), viewer);
        flags.saveContext(id, ContextRules.merge(flag.context(), request.context()));
        flags.audit(id, viewer.userId(), "CONTEXT_UPDATED", flag.status(), flag.status(), null, null, request.context(), day.now(), null);
        return get(id, viewer);
    }

    public Dto.Activity activity(long id, Viewer viewer) {
        Dto.Flag flag = get(id, viewer);
        List<Delivery> thatDay = day.arrivedBy(day.now()).stream()
                .filter(d -> LocalDate.ofInstant(d.occurredAt(), zone).equals(flag.day())).toList();
        List<Delivery> own = thatDay.stream()
                .filter(d -> flag.workerRef() != null ? d.workerRef().equals(flag.workerRef()) : d.areaPath().equals(flag.areaPath())).toList();
        List<Dto.HourCount> hours = own.stream()
                .collect(Collectors.groupingBy(d -> d.occurredAt().atZone(zone).getHour(), TreeMap::new, Collectors.counting()))
                .entrySet().stream().map(e -> new Dto.HourCount(e.getKey(), e.getValue())).toList();
        Instant lastSync = own.stream().map(Delivery::arrivedAt).max(Instant::compareTo).orElse(null);
        List<Dto.WorkerFlag> others = flags.othersOfWorker(flag, viewer);
        return new Dto.Activity(flag.workerRef(), flag.areaPath(), flag.day(), hours, usualHours(flag, thatDay), lastSync,
                others.stream().map(Dto.WorkerFlag::id).toList(), others);
    }

    /** For each hour, the usual number of deliveries of the other workers nearby. Someone who recorded nothing in that hour counts as 0. */
    private List<Dto.HourCount> usualHours(Dto.Flag flag, List<Delivery> thatDay) {
        if (flag.workerRef() == null) return List.of();
        record Worker(String ref, String areaPath, Map<Integer, Long> byHour) {}
        List<Worker> workers = thatDay.stream().collect(Collectors.groupingBy(Delivery::workerRef)).entrySet().stream()
                .map(e -> new Worker(e.getKey(), e.getValue().get(0).areaPath(), e.getValue().stream()
                        .collect(Collectors.groupingBy(d -> d.occurredAt().atZone(zone).getHour(), Collectors.counting())))).toList();
        List<Worker> others = new Peers<>(workers, Worker::areaPath).around(flag.areaPath(), w -> !w.ref().equals(flag.workerRef()));
        if (others.isEmpty()) return List.of();
        return IntStream.range(0, 24)
                .mapToObj(hour -> new Dto.HourCount(hour, Peers.usual(others.stream().map(w -> w.byHour().getOrDefault(hour, 0L)).toList())))
                .filter(h -> h.deliveries() > 0).toList();
    }

    private FlagRepository.Current editable(long id, int rowVersion, Viewer viewer) {
        FlagRepository.Current flag = flags.lock(id, viewer).orElseThrow(FlagService::notFound);
        if (!viewer.canAct(flag.areaPath(), flag.level())) {
            throw new ApiException(403, "NOT_ESCALATED", "This flag was not handled in time and is reported now. You can read it, but not change it.");
        }
        if (flag.rowVersion() != rowVersion) {
            throw new ApiException(409, "CHANGED", "Someone else changed this flag. Reload it.");
        }
        if (Move.FINAL.contains(flag.status())) throw new ApiException(422, "FINAL", "This flag is already finished.");
        return flag;
    }

    private void checkContext(ObjectNode changes, Viewer viewer) {
        ContextRules.check(changes);
        List<Long> linked = new ArrayList<>();
        changes.path("linked_flag_ids").forEach(n -> linked.add(n.asLong()));
        if (flags.countExisting(linked, viewer) != linked.stream().distinct().count()) {
            throw new ApiException(422, "INVALID", "A linked flag was not found.", "context.linked_flag_ids");
        }
    }

    private static ApiException invalid(String message, String field) {
        return new ApiException(422, "INVALID", message, field);
    }

    private static ApiException notFound() {
        return new ApiException(404, "NOT_FOUND", "Flag not found.");
    }
}
