package org.egov.fieldwatch.ai;

import com.sun.net.httpserver.HttpServer;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import org.egov.fieldwatch.FieldWatchApplication;
import org.egov.fieldwatch.engine.MadeUpCampaign;
import org.egov.fieldwatch.engine.MadeUpHistory;
import org.springframework.boot.SpringApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

/**
 * Learning rules with two MADE-UP campaigns, on this computer only. See AI.md. Campaign 1 is loaded and decided. Open
 * http://localhost:8094 to start campaign 2 with the rules that were accepted. Ten seconds later it has advice for the day.
 * With FIELDWATCH_AGENT_URL and FIELDWATCH_AGENT_TOKEN it uses the AI agent, otherwise the engine counts. Users cm (campaign manager), d and s1, password "demo".
 */
public final class RuleLearningDemo {
    private static ConfigurableApplicationContext app;

    private RuleLearningDemo() {}

    public static void main(String[] args) throws Exception {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        start(postgres, 1);
        JdbcClient db = app.getBean(JdbcClient.class);
        db.sql("""
                INSERT INTO assignment VALUES ('cm','d1/',3,'cm@example.org'), ('d','d1/',2,'d@example.org'), ('s1','d1/b1/',1,'s1@example.org'),
                ('s2','d1/b2/',1,'s2@example.org')""").update();
        MadeUpCampaign.decide(db, "Made-up campaign 1");
        HttpServer control = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 8094), 0);
        control.createContext("/", exchange -> {
            String text = "<form method=post><button>Start campaign 2 with the accepted rules</button></form>";
            if (exchange.getRequestMethod().equals("POST")) {
                app.close();
                start(postgres, 2);
                text = "Campaign 2 has started. Go back to FieldWatch and sign in again.";
            }
            byte[] page = ("<!doctype html><title>Demo</title><p style='font:18px sans-serif'>" + text).getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "text/html; charset=utf-8");
            exchange.sendResponseHeaders(200, page.length);
            exchange.getResponseBody().write(page);
            exchange.close();
        });
        control.start();
    }

    private static void start(EmbeddedPostgres postgres, int campaign) {
        String hash = new BCryptPasswordEncoder(4).encode("demo");
        LocalDate day = campaign == 1 ? LocalDate.parse("2026-01-15") : LocalDate.parse("2026-02-12");
        String name = "Made-up campaign " + campaign;
        app = SpringApplication.run(new Class<?>[] {FieldWatchApplication.class, MadeUpHistory.class}, new String[] {"--server.address=127.0.0.1", "--server.port=8092",
                "--spring.datasource.url=" + postgres.getJdbcUrl("postgres", "postgres"), "--spring.datasource.username=postgres",
                "--spring.datasource.password=postgres", "--fieldwatch.database-url=", "--spring.kafka.bootstrap-servers=",
                "--fieldwatch.demo.enabled=false", "--fieldwatch.ai.enabled=false", "--fieldwatch.campaign=" + name, "--fieldwatch.day=" + day,
                "--fieldwatch.replay-speed=0", "--fieldwatch.agent.show-flag-order=true", "--fieldwatch.agent.every=1m",
                "--fieldwatch.auth.users=cm:" + hash + ",d:" + hash + ",s1:" + hash + ",s2:" + hash});
        // The flags of the day before are still open when the second campaign's next day starts.
        if (campaign == 2) MadeUpCampaign.run(app, day.minusDays(1), name, MadeUpHistory.dayBefore(day, day.minusDays(1)));
        MadeUpCampaign.run(app, day, name, campaign);
    }
}
