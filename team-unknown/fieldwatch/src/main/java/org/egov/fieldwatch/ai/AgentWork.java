package org.egov.fieldwatch.ai;

import jakarta.annotation.PreDestroy;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.egov.fieldwatch.config.Limits;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.stereotype.Component;

/**
 * Runs the AI work of a campaign day. Each job has its own thread, so a slow answer for one never holds up the other, and checks and
 * alerts never wait for either.
 */
@Component
class AgentWork {
    private static final Logger log = LoggerFactory.getLogger(AgentWork.class);

    private final DayAdvice advice;
    private final FlagOrder order;
    private final AgentProperties properties;
    private final ScheduledExecutorService adviceWorker = Executors.newSingleThreadScheduledExecutor(r -> new Thread(r, "agent-day-advice"));
    private final ScheduledExecutorService orderWorker = Executors.newSingleThreadScheduledExecutor(r -> new Thread(r, "agent-flag-order"));

    AgentWork(DayAdvice advice, FlagOrder order, AgentProperties properties) {
        this.advice = advice;
        this.order = order;
        this.properties = properties;
    }

    @EventListener(ApplicationReadyEvent.class)
    void start() {
        long every = properties.every().toMillis();
        adviceWorker.scheduleWithFixedDelay(() -> run("Day advice", advice::prepare), Math.min(every, Limits.current().ai().firstLook().toMillis()), every, TimeUnit.MILLISECONDS);
        orderWorker.scheduleWithFixedDelay(() -> run("Flag order", order::refresh), Math.min(every, Limits.current().ai().firstLook().toMillis()), every, TimeUnit.MILLISECONDS);
    }

    @PreDestroy
    void stop() {
        adviceWorker.shutdownNow();
        orderWorker.shutdownNow();
    }

    /** An exception would end the schedule, so it is only logged. Only its kind: its text could hold data. */
    private static void run(String name, Runnable job) {
        try {
            job.run();
        } catch (InsightModel.Unavailable e) {
            log.warn("{}: {}. It is tried again at the next round", name, e.getMessage());
        } catch (RuntimeException e) {
            log.error("{} failed: {}", name, NestedExceptionUtils.getMostSpecificCause(e).getClass().getSimpleName());
        }
    }
}
