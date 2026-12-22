package org.egov.fieldwatch.api;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;
import java.util.stream.Collectors;
import org.egov.fieldwatch.checks.Delivery;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.engine.CampaignDay;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Rules for reading and changing a flag. Each change and its audit row are saved together. */
@Service
class FlagService {
    private final FlagRepository flags;
    private final CampaignDay day;
    private final ZoneId zone;

    FlagService(FlagRepository flags, CampaignDay day, FieldWatchProperties properties) {
        this.flags = flags;
        this.day = day;
        this.zone = properties.timezone();
    }

    Dto.Flag get(long id) {
        return flags.find(id).orElseThrow(FlagService::notFound);
    }

    @Transactional
    Dto.Flag transition(long id, Dto.TransitionRequest request, String actor) {
        FlagRepository.Current flag = editable(id, request.rowVersion());
        Move move = request.action();
        if (!move.from.contains(flag.status())) {
            throw new ApiException(422, "MOVE_NOT_ALLOWED", move + " is not possible from " + flag.status() + ".");
        }
        ObjectNode changes = request.context() == null ? JsonNodeFactory.instance.objectNode() : request.context();
        checkContext(changes);
        ObjectNode context = ContextRules.merge(flag.context(), changes);

        List<String> missing = new ArrayList<>();
        if (move.requiredContext != null && context.path(move.requiredContext).asText().isBlank()) {
            missing.add("context." + move.requiredContext);
        }
        if (move == Move.DISMISS) {
            if (request.reasonCode() == null) missing.add("reason_code");
            if (request.note() == null || request.note().isBlank()) missing.add("note");
        }
        if (!missing.isEmpty()) {
            throw new ApiException(422, "MISSING_FIELD", "Fill in the missing fields first.", missing.toArray(String[]::new));
        }
        flags.saveMove(id, context, move.to);
        flags.audit(id, actor, move.name(), flag.status(), move.to,
                request.reasonCode() == null ? null : request.reasonCode().name(), request.note(), changes, day.now());
        return get(id);
    }

    @Transactional
    Dto.Flag updateContext(long id, Dto.ContextRequest request, String actor) {
        FlagRepository.Current flag = editable(id, request.rowVersion());
        checkContext(request.context());
        flags.saveContext(id, ContextRules.merge(flag.context(), request.context()));
        flags.audit(id, actor, "CONTEXT_UPDATED", flag.status(), flag.status(), null, null, request.context(), day.now());
        return get(id);
    }

    Dto.Activity activity(long id) {
        Dto.Flag flag = get(id);
        List<Delivery> own = day.arrivedBy(day.now()).stream()
                .filter(d -> flag.workerRef() != null ? d.workerRef().equals(flag.workerRef()) : d.areaPath().equals(flag.areaPath()))
                .filter(d -> LocalDate.ofInstant(d.occurredAt(), zone).equals(flag.day())).toList();
        List<Dto.HourCount> hours = own.stream()
                .collect(Collectors.groupingBy(d -> d.occurredAt().atZone(zone).getHour(), TreeMap::new, Collectors.counting()))
                .entrySet().stream().map(e -> new Dto.HourCount(e.getKey(), e.getValue())).toList();
        Instant lastSync = own.stream().map(Delivery::arrivedAt).max(Instant::compareTo).orElse(null);
        return new Dto.Activity(flag.workerRef(), flag.areaPath(), flag.day(), hours, lastSync, flags.othersOfWorker(flag));
    }

    private FlagRepository.Current editable(long id, int rowVersion) {
        FlagRepository.Current flag = flags.lock(id).orElseThrow(FlagService::notFound);
        if (flag.rowVersion() != rowVersion) {
            throw new ApiException(409, "CHANGED", "Someone else changed this flag. Reload it.");
        }
        if (Move.FINAL.contains(flag.status())) throw new ApiException(422, "FINAL", "This flag is already finished.");
        return flag;
    }

    private void checkContext(ObjectNode changes) {
        ContextRules.check(changes);
        List<Long> linked = new ArrayList<>();
        changes.path("linked_flag_ids").forEach(n -> linked.add(n.asLong()));
        if (flags.countExisting(linked) != linked.stream().distinct().count()) {
            throw new ApiException(422, "INVALID", "A linked flag was not found.", "context.linked_flag_ids");
        }
    }

    private static ApiException notFound() {
        return new ApiException(404, "NOT_FOUND", "Flag not found.");
    }
}
