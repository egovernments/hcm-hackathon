package org.egov.fieldwatch.ai;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.egov.fieldwatch.FieldWatchApplication;
import org.egov.fieldwatch.engine.CampaignDay;
import org.egov.fieldwatch.engine.MadeUpDay;
import org.egov.fieldwatch.store.CaseStore;
import org.springframework.boot.SpringApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;

/**
 * Starts the engine on this computer only, with a throw-away database and MADE-UP flags and visits. See AI.md.
 * Users d (district supervisor), s1 and s2 (field supervisors) sign in with the password "demo".
 */
public final class AiLocalDemo {
    private AiLocalDemo() {}

    public static void main(String[] args) throws Exception {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        String hash = new BCryptPasswordEncoder(4).encode("demo");
        // Arguments win over anything loaded from .env, so the demo never touches a real database.
        ConfigurableApplicationContext app = SpringApplication.run(FieldWatchApplication.class,
                "--server.address=127.0.0.1", "--server.port=" + System.getenv().getOrDefault("DEMO_PORT", "8090"),
                "--spring.datasource.url=" + postgres.getJdbcUrl("postgres", "postgres"),
                "--spring.datasource.username=postgres", "--spring.datasource.password=postgres",
                "--fieldwatch.database-url=", "--spring.kafka.bootstrap-servers=", "--fieldwatch.demo.enabled=false",
                "--fieldwatch.day=" + MadeUpHistory.DAY.plusDays(2), "--fieldwatch.tenant=" + MadeUpHistory.TENANT, "--fieldwatch.replay-speed=0",
                "--fieldwatch.auth.users=d:" + hash + ",s1:" + hash + ",s2:" + hash,
                "--fieldwatch.ai.first-run-ms=86400000");
        MadeUpHistory.load(app.getBean(JdbcClient.class));
        MadeUpDay.load(app.getBean(CampaignDay.class), MadeUpHistory.newestDay());
        app.getBean(CaseStore.class).group(app.getBean(CampaignDay.class).now());
    }
}
