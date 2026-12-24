package org.egov.fieldwatch.campaigns;

import jakarta.annotation.PreDestroy;
import jakarta.servlet.ServletContext;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.stream.Stream;
import lombok.extern.slf4j.Slf4j;
import org.egov.fieldwatch.campaigns.CampaignsProperties.Campaign;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.stereotype.Component;

/** Starts the campaigns of FIELDWATCH_CAMPAIGNS_MORE, one after the other, once the service itself is up. */
@Slf4j
@Component
public class MoreCampaigns {
    private final List<CampaignEngine> running = new CopyOnWriteArrayList<>();
    private final CampaignsProperties settings;
    private final List<Campaign> campaigns;
    private final ConfigurableEnvironment environment;
    private final ServletContext web;
    private final RunningCampaign ours;
    /** The list of the service, in a campaign that was started by one. Null in the service itself. */
    private volatile MoreCampaigns service;

    MoreCampaigns(CampaignsProperties settings, FieldWatchProperties own, ConfigurableEnvironment environment, ServletContext web, RunningCampaign ours) {
        this.settings = settings;
        this.campaigns = settings.all();
        this.environment = environment;
        this.web = web;
        this.ours = ours;
        Set<List<String>> known = new HashSet<>();
        known.add(List.of(String.valueOf(own.tenant()), String.valueOf(own.campaign())));
        for (Campaign c : campaigns) {
            if (!known.add(List.of(c.tenant(), c.id()))) throw new IllegalStateException("FIELDWATCH_CAMPAIGNS_MORE: " + c.id() + " is there twice");
            settings.schemaOf(c);
        }
    }

    /** One that cannot start does not stop the others, such as when its schema is missing and may not be made. */
    @EventListener(ApplicationReadyEvent.class)
    void start() {
        for (Campaign c : campaigns) {
            String schema = settings.schemaOf(c);
            try {
                running.add(CampaignEngine.start(c, schema, settings.connections(), environment, web, this));
                log.info("Campaign {} of {} runs too, in the schema {}", c.id(), c.tenant(), schema);
            } catch (Exception e) {
                log.error("Campaign {} of {} did not start, in the schema {}: {}", c.id(), c.tenant(), schema,
                        NestedExceptionUtils.getMostSpecificCause(e).getMessage());
            }
        }
    }

    List<CampaignEngine> running() {
        return running;
    }

    void startedBy(MoreCampaigns service) {
        this.service = service;
    }

    /** The campaigns of a state that this user manages. The list is the same whichever of them the user signed in to. */
    public List<RunningCampaign> managedBy(String userId, String tenant) {
        MoreCampaigns all = service;
        if (all != null) return all.managedBy(userId, tenant);
        return Stream.concat(Stream.of(ours), running.stream().map(CampaignEngine::running)).filter(c -> c.isManagedBy(userId, tenant)).toList();
    }

    @PreDestroy
    void stop() {
        running.forEach(CampaignEngine::close);
    }
}
