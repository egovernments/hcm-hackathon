package org.egov.fieldwatch.api;

import jakarta.annotation.PostConstruct;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.egov.fieldwatch.auth.Viewer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.MediaType;
import org.springframework.scheduling.concurrent.CustomizableThreadFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * Tells every open dashboard which flags changed. Looks for changes once a second, and only while a dashboard is open.
 * Has its own threads: loading the campaign day must not delay it, and one slow browser must not delay the others.
 */
@Component
class LiveUpdates {
    private static final Logger log = LoggerFactory.getLogger(LiveUpdates.class);

    private final FlagChanges changes;
    private final int checkSeconds;
    private final int maxOpen;
    private final int maxPerUser;
    private final Set<Listener> open = ConcurrentHashMap.newKeySet();
    private final ScheduledExecutorService clock = Executors.newSingleThreadScheduledExecutor(daemon("live-clock-"));
    private final ExecutorService senders = Executors.newCachedThreadPool(daemon("live-send-"));
    private int seconds;
    private boolean failing;

    /**
     * Every check-seconds the sign-in is checked again and an empty line keeps proxies from closing the connection.
     * At most max-open dashboards are connected at once, and max-per-user of one user.
     */
    LiveUpdates(FlagChanges changes, @Value("${fieldwatch.live.check-seconds}") int checkSeconds,
                @Value("${fieldwatch.live.max-open}") int maxOpen, @Value("${fieldwatch.live.max-per-user}") int maxPerUser) {
        this.changes = changes;
        this.checkSeconds = checkSeconds;
        this.maxOpen = maxOpen;
        this.maxPerUser = maxPerUser;
    }

    private static CustomizableThreadFactory daemon(String name) {
        CustomizableThreadFactory threads = new CustomizableThreadFactory(name);
        threads.setDaemon(true);
        return threads;
    }

    @PostConstruct
    void start() {
        clock.scheduleWithFixedDelay(this::everySecond, 1, 1, TimeUnit.SECONDS);
    }

    /** Before the web server stops, because it waits for open connections. */
    @EventListener(ContextClosedEvent.class)
    void stop() {
        clock.shutdownNow();
        open.forEach(Listener::end);
        senders.shutdown();
    }

    /** Empty when too many are open. The dashboard then refreshes on a timer, as it does without live updates. */
    synchronized Optional<SseEmitter> open(Viewer viewer, Supplier<Optional<Viewer>> signIn) {
        long own = open.stream().filter(l -> l.viewer.userId().equals(viewer.userId())).count();
        if (open.size() >= maxOpen || own >= maxPerUser) return Optional.empty();
        if (open.isEmpty()) changes.startFromNow();
        Listener listener = new Listener(viewer, signIn);
        open.add(listener);
        listener.keepAlive(viewer);
        return Optional.of(listener.emitter);
    }

    private synchronized void everySecond() {
        if (open.isEmpty()) return;
        try {
            if (++seconds % checkSeconds == 0) open.forEach(Listener::checkSignIn);
            List<FlagChanges.Change> news = changes.next();
            if (!news.isEmpty()) open.forEach(l -> l.tell(news));
            failing = false;
        } catch (RuntimeException e) {
            if (!failing) log.warn("Live updates paused, will retry: {}", e.getMessage());
            failing = true;
        }
    }

    /** One open dashboard. At most one thread writes to it at a time; what happens meanwhile waits and goes out together. */
    private final class Listener {
        private final SseEmitter emitter = new SseEmitter(0L); // no time limit, the sign-in is checked instead
        private final Supplier<Optional<Viewer>> signIn;
        private final Map<Long, FlagChanges.Message> waiting = new LinkedHashMap<>();
        private volatile Viewer viewer;
        private boolean ping;
        private boolean over;
        private boolean sending;

        Listener(Viewer viewer, Supplier<Optional<Viewer>> signIn) {
            this.viewer = viewer;
            this.signIn = signIn;
            emitter.onCompletion(() -> open.remove(this));
            emitter.onError(e -> open.remove(this));
        }

        void checkSignIn() {
            signIn.get().ifPresentOrElse(this::keepAlive, this::end);
        }

        synchronized void keepAlive(Viewer now) {
            viewer = now;
            ping = true;
            wake();
        }

        synchronized void end() {
            over = true;
            wake();
        }

        synchronized void tell(List<FlagChanges.Change> news) {
            List<String> areas = viewer.areas();
            news.stream().filter(c -> areas.stream().anyMatch(c.areaPath()::startsWith))
                    .forEach(c -> waiting.merge(c.message().id(), c.message(), FlagChanges.Message::then));
            if (!waiting.isEmpty()) wake();
        }

        private void wake() {
            if (sending) return;
            sending = true;
            senders.execute(this::send);
        }

        private void send() {
            try {
                for (List<SseEmitter.SseEventBuilder> events = take(); !events.isEmpty(); events = take()) {
                    for (SseEmitter.SseEventBuilder event : events) emitter.send(event);
                }
            } catch (IOException | IllegalStateException e) {
                open.remove(this); // the browser is gone
            }
        }

        private synchronized List<SseEmitter.SseEventBuilder> take() {
            List<SseEmitter.SseEventBuilder> events = new ArrayList<>();
            if (over) {
                emitter.complete();
                return events;
            }
            if (ping) events.add(SseEmitter.event().comment("ping"));
            waiting.values().forEach(m -> events.add(SseEmitter.event().name("flag").data(m, MediaType.APPLICATION_JSON)));
            waiting.clear();
            ping = false;
            sending = !events.isEmpty();
            return events;
        }
    }
}
