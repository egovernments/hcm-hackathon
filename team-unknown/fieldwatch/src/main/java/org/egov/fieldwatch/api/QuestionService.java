package org.egov.fieldwatch.api;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.ai.AskProperties;
import org.egov.fieldwatch.ai.Asker;
import org.egov.fieldwatch.ai.InsightModel;
import org.egov.fieldwatch.auth.Viewer;
import org.springframework.stereotype.Service;

/** Ask FieldWatch: a question about flags, answered from the user's own areas. It never changes anything, and no question is kept. */
@Slf4j
@Service
@RequiredArgsConstructor
public class QuestionService {
    private final Asker asker;
    private final AskProperties properties;
    private final Map<String, Deque<Instant>> asked = new ConcurrentHashMap<>();

    public Asker.Answer readyMade(String id, Viewer viewer) {
        return asker.suggested(id, viewer).orElseThrow(() -> new ApiException(422, "INVALID", "Unknown question.", "Question.readyMade"));
    }

    public Asker.Answer typed(String text, List<String> earlier, Viewer viewer) {
        if (text == null || text.isBlank()) throw new ApiException(422, "MISSING_FIELD", "Type a question first.", "Question.text");
        if (!asker.isOn()) throw new ApiException(503, "AI_OFF", "Typed questions are switched off. Please choose a ready-made question.");
        count(viewer.userId());
        try {
            return asker.ask(text, earlier == null ? List.of() : earlier, viewer);
        } catch (InsightModel.Unavailable e) {
            log.warn("A question was not answered: {}", e.getMessage());
            throw new ApiException(503, "AI_AWAY", "The AI did not answer. Please try again, or choose a ready-made question.");
        }
    }

    /** Only signed-in users are counted, so the map cannot grow beyond our users. */
    private void count(String user) {
        Instant now = Instant.now();
        Deque<Instant> times = asked.computeIfAbsent(user, u -> new ArrayDeque<>());
        synchronized (times) {
            while (!times.isEmpty() && times.peekFirst().isBefore(now.minus(Duration.ofMinutes(1)))) times.removeFirst();
            if (times.size() >= properties.perMinute()) throw new ApiException(429, "TOO_MANY", "Too many questions at once. Please wait a minute.");
            times.addLast(now);
        }
    }
}
