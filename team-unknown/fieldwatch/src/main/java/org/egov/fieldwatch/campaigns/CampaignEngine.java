package org.egov.fieldwatch.campaigns;

import jakarta.servlet.Filter;
import jakarta.servlet.ServletConfig;
import jakarta.servlet.ServletContext;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.egov.fieldwatch.FieldWatchApplication;
import org.egov.fieldwatch.auth.Assignments;
import org.egov.fieldwatch.auth.SignInFilter;
import org.egov.fieldwatch.auth.Viewers;
import org.egov.fieldwatch.campaigns.CampaignsProperties.Campaign;
import org.springframework.boot.Banner;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.context.properties.source.ConfigurationPropertySources;
import org.springframework.boot.web.servlet.context.AnnotationConfigServletWebApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.web.context.support.StandardServletEnvironment;
import org.springframework.web.servlet.DispatcherServlet;

/**
 * One more campaign in the same service. It has everything of its own: settings, clock, schema, rules, users, sign-ins and timers.
 * Only the web server is shared, so nothing of one state can show up in another.
 */
final class CampaignEngine {
    private final Campaign campaign;
    private final ConfigurableApplicationContext context;
    private final DispatcherServlet calls;
    private final Filter signIn;
    private final Viewers viewers;
    private final Assignments assignments;

    private CampaignEngine(Campaign campaign, ConfigurableApplicationContext context, ServletContext web) throws ServletException {
        this.campaign = campaign;
        this.context = context;
        this.signIn = context.getBean(SignInFilter.class);
        this.viewers = context.getBean(Viewers.class);
        this.assignments = context.getBean(Assignments.class);
        this.calls = context.getBean(DispatcherServlet.class);
        calls.init(new Named("campaign " + campaign.tenant() + " " + campaign.id(), web));
    }

    /** Makes its tables when they are missing, and starts its timers. All settings that are not about the campaign are those of the service. */
    static CampaignEngine start(Campaign campaign, String schema, int connections, ConfigurableEnvironment service, ServletContext web, MoreCampaigns all)
            throws ServletException {
        ConfigurableApplicationContext context = new SpringApplicationBuilder(FieldWatchApplication.class)
                .environment(environment(service, settings(campaign, schema, connections, service)))
                .contextFactory(type -> {
                    var own = new AnnotationConfigServletWebApplicationContext(); // the kind without a web server
                    own.setServletContext(web);
                    return own;
                })
                .bannerMode(Banner.Mode.OFF).registerShutdownHook(false).run();
        context.getBean(MoreCampaigns.class).startedBy(all);
        return new CampaignEngine(campaign, context, web);
    }

    private static Map<String, Object> settings(Campaign campaign, String schema, int connections, ConfigurableEnvironment service) {
        Map<String, Object> own = new HashMap<>(Map.of(
                "fieldwatch.tenant", campaign.tenant(), "fieldwatch.campaign", campaign.id(), "fieldwatch.day", campaign.day().toString(),
                "spring.datasource.url", inSchema(service.getRequiredProperty("spring.datasource.url"), schema),
                "spring.datasource.hikari.maximum-pool-size", connections, "spring.flyway.schemas", schema,
                "spring.task.scheduling.thread-name-prefix", campaign.tenant() + campaign.id().substring(campaign.id().lastIndexOf('-')) + "-"));
        if (campaign.timezone() != null) own.put("fieldwatch.timezone", campaign.timezone().getId());
        // What campaigns learned is kept in the service's own schema, so a campaign here is offered what others of its state and kind accepted.
        String memory = service.getProperty("fieldwatch.learning.memory-schema", "");
        String shared = memory.isBlank() ? schemaOf(service.getRequiredProperty("spring.datasource.url")) : memory;
        if (!shared.isEmpty()) own.put("fieldwatch.learning.memory-schema", shared);
        // These name other days and campaigns of the service's own campaign.
        for (String name : List.of("campaigns.more", "tuning.engine.next-days", "figures.last-campaign", "figures.last-day")) own.put("fieldwatch." + name, "");
        return own;
    }

    /** The schema a database address names, or empty. Only a plain name, as it is written into SQL. */
    static String schemaOf(String url) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("[?&]currentSchema=([a-z_][a-z0-9_]{0,62})(?:&|$)").matcher(url);
        return m.find() ? m.group(1) : "";
    }

    static String inSchema(String url, String schema) {
        String bare = url.replaceAll("(?<=[?&])currentSchema=[^&]*&?", "").replaceAll("[?&]$", "");
        return bare + (bare.contains("?") ? "&" : "?") + "currentSchema=" + schema;
    }

    private static ConfigurableEnvironment environment(ConfigurableEnvironment service, Map<String, Object> own) {
        StandardServletEnvironment environment = new StandardServletEnvironment();
        MutablePropertySources sources = environment.getPropertySources();
        sources.stream().toList().forEach(s -> sources.remove(s.getName()));
        service.getPropertySources().stream().filter(s -> !ConfigurationPropertySources.isAttachedConfigurationPropertySource(s)).forEach(sources::addLast);
        sources.addFirst(new MapPropertySource("campaign", own));
        return environment;
    }

    /** Whether this is the campaign, or the state, somebody named at sign-in. */
    boolean isAt(String place) {
        return campaign.tenant().equalsIgnoreCase(place) || campaign.id().equalsIgnoreCase(place);
    }

    RunningCampaign running() {
        return context.getBean(RunningCampaign.class);
    }

    boolean hasUser(String userId) {
        return !assignments.of(userId).isEmpty();
    }

    boolean hasSignIn(String token) {
        return viewers.isSignedIn(token);
    }

    /** Answers a call as a service of its own would, sign-in check included. */
    void handle(HttpServletRequest request, HttpServletResponse response) throws ServletException, IOException {
        signIn.doFilter(request, response, calls::service);
    }

    void close() {
        calls.destroy();
        context.close();
    }

    private record Named(String getServletName, ServletContext getServletContext) implements ServletConfig {
        @Override
        public String getInitParameter(String name) {
            return null;
        }

        @Override
        public Enumeration<String> getInitParameterNames() {
            return Collections.emptyEnumeration();
        }
    }
}
