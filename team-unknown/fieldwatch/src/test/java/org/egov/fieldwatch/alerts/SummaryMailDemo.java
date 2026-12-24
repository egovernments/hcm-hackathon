package org.egov.fieldwatch.alerts;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.egov.fieldwatch.FieldWatchApplication;
import org.egov.fieldwatch.checks.Finding;
import org.egov.fieldwatch.checks.Rule;
import org.egov.fieldwatch.checks.RuleBook;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.egov.fieldwatch.store.CaseStore;
import org.egov.fieldwatch.store.FindingStore;
import org.springframework.boot.SpringApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.web.util.HtmlUtils;

/**
 * Shows our emails on this computer only, with a throw-away database and MADE-UP flags. Nothing is really sent: a page at
 * http://localhost:8100 stands in for the mail service. One button moves the clock to the next 07:00 or 19:00, for the daily summary. The other
 * shows the email about new high flags.
 */
public final class SummaryMailDemo {
    private static final LocalDateTime START = LocalDateTime.parse("2026-01-15T07:00");
    private static final DateTimeFormatter CLOCK = DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm:ss", Locale.ENGLISH);

    record Mail(String to, String subject, String body, LocalDateTime at) {}

    /** In place of Kafka and egov-notification-mail. */
    static class Inbox {
        static final List<Mail> MAILS = new CopyOnWriteArrayList<>();
        static volatile LocalDateTime clock = START;

        @Bean
        @Primary
        EmailChannel inboxChannel(FieldWatchProperties properties) {
            return new EmailChannel(null, "inbox", "none", properties, Duration.ofSeconds(1)) {
                @Override
                public void sendHtml(String to, String subject, String body) {
                    MAILS.add(0, new Mail(to, subject, body, clock));
                }

                @Override
                public void send(String to, String subject, String body) {
                    MAILS.add(0, new Mail(to, subject, "<pre style=\"white-space:pre-wrap\">" + HtmlUtils.htmlEscape(body) + "</pre>", clock));
                }
            };
        }
    }

    private final JdbcClient db;
    private final FindingStore store;
    private final CaseStore cases;
    private final SummarySender sender;
    private final AlertSender alerts;
    private final RuleBook rules;
    private final ZoneId zone;
    private int worker;
    /** Seconds the live show still runs. */
    private int left;

    private SummaryMailDemo(ConfigurableApplicationContext app) {
        this.db = app.getBean(JdbcClient.class);
        this.store = app.getBean(FindingStore.class);
        this.cases = app.getBean(CaseStore.class);
        this.sender = app.getBean(SummarySender.class);
        this.alerts = app.getBean(AlertSender.class);
        this.rules = app.getBean(RuleBook.class);
        this.zone = app.getBean(FieldWatchProperties.class).timezone();
    }

    public static void main(String[] args) throws Exception {
        EmbeddedPostgres postgres = EmbeddedPostgres.start();
        String hash = new BCryptPasswordEncoder(4).encode("demo");
        // Arguments win over anything loaded from .env, so the demo never touches a real database or mail service.
        ConfigurableApplicationContext app = SpringApplication.run(new Class<?>[] {FieldWatchApplication.class, Inbox.class}, new String[] {
            "--server.address=127.0.0.1", "--server.port=8098", "--spring.datasource.url=" + postgres.getJdbcUrl("postgres", "postgres"),
            "--spring.datasource.username=postgres", "--spring.datasource.password=postgres", "--fieldwatch.database-url=",
            "--spring.kafka.bootstrap-servers=", "--fieldwatch.demo.enabled=false", "--fieldwatch.day=", "--fieldwatch.tenant=aa",
            "--fieldwatch.campaign=made-up", "--fieldwatch.timezone=Asia/Kolkata", "--fieldwatch.summary.enabled=true",
            "--fieldwatch.summary.times=07:00,19:00", "--fieldwatch.run-every-ms=86400000", // only the button moves the clock
            "--fieldwatch.alerts.dashboard-url=http://localhost:5180", "--fieldwatch.auth.users=s1:" + hash + ",s2:" + hash + ",d:" + hash + ",m:" + hash,
            "--fieldwatch.ai.enabled=false", "--fieldwatch.ai.first-run-ms=86400000"});
        SummaryMailDemo demo = new SummaryMailDemo(app);
        demo.startOver();
        HttpServer page = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 8100), 0);
        page.createContext("/", demo::answer);
        page.start();
        Executors.newSingleThreadScheduledExecutor().scheduleAtFixedRate(demo::fiveSeconds, 5, 5, TimeUnit.SECONDS);
    }

    private synchronized void answer(HttpExchange call) throws IOException {
        if (call.getRequestMethod().equals("POST")) {
            switch (call.getRequestURI().getPath()) {
                case "/again" -> startOver();
                case "/live" -> live();
                default -> next();
            }
            call.getResponseHeaders().add("Location", "/");
            call.sendResponseHeaders(303, -1);
        } else {
            byte[] html = html().getBytes(StandardCharsets.UTF_8);
            call.getResponseHeaders().add("Content-Type", "text/html; charset=utf-8");
            call.sendResponseHeaders(200, html.length);
            call.getResponseBody().write(html);
        }
        call.close();
    }

    private void startOver() {
        db.sql("TRUNCATE outbox, flag_event, flag, flag_case, flag_case_item, assignment, summary_mail").update();
        db.sql("INSERT INTO assignment VALUES ('s1','d1/b1/',1,'s1@example.org'), ('s2','d1/b2/',1,'s2@example.org'), ('d','d1/',2,'d@example.org'),"
                + " ('m','d1/',3,'m@example.org')").update();
        Inbox.MAILS.clear();
        Inbox.clock = START;
        left = 0;
    }

    /** Two high flags, a medium and a low one are raised, and nobody opens them. Only the high ones make an email. */
    private void live() {
        startOver();
        Inbox.clock = START.withHour(10);
        for (String severity : List.of("high", "high", "medium", "low")) {
            raise(rules.rules().stream().filter(r -> r.severity().equals(severity)).findFirst().orElseThrow().id(), "d1/b1/a1/", 1, 27, 20);
        }
        left = 40;
        send();
    }

    /** The clock of the live show runs as fast as the real one. */
    private synchronized void fiveSeconds() {
        if (left <= 0) return;
        left -= 5;
        Inbox.clock = Inbox.clock.plusSeconds(5);
        send();
    }

    private void send() {
        var now = Inbox.clock.atZone(zone).toInstant();
        store.escalate(now);
        alerts.send(now, now);
    }

    /** Lives through the next 12 hours, one hour at a time, as the engine does. By day many flags come in, by night a few late ones. */
    private void next() {
        boolean day = Inbox.clock.getHour() == 7;
        for (int hour = 1; hour <= 12; hour++) {
            Inbox.clock = Inbox.clock.plusHours(1);
            if (day && hour == 3) raise("R-RATE-01", "d1/b1/a1/", 2, 27, 20);
            if (day && hour == 5) raise("R-SYNC-01", "d1/b1/a2/", 6, 30, 24);
            if (day && hour == 9) raise("R-SYNC-01", "d1/b2/a3/", 3, 27, 24);
            if (day && hour == 11) raise("R-RATE-01", "d1/b1/a2/", 1, 41, 20);
            if (!day && hour == 4) raise("R-HOURS-01", "d1/b1/a1/", 2, 7, 4);
            if (hour == 6) {
                db.sql("""
                        WITH done AS (UPDATE flag SET status = 'DISMISSED' WHERE id IN (SELECT id FROM flag WHERE status = 'NEW' ORDER BY id LIMIT 2) RETURNING id)
                        INSERT INTO flag_event (flag_id, actor, action, from_status, to_status, reason_code, at)
                        SELECT id, 's1', 'DISMISS', 'NEW', 'DISMISSED', 'BULK_ENTRY', :at FROM done""")
                        .param("at", Inbox.clock.atZone(zone).toOffsetDateTime()).update();
            }
            var now = Inbox.clock.atZone(zone).toInstant();
            cases.group(now);
            store.escalate(now);
        }
        var now = Inbox.clock.atZone(zone).toInstant();
        sender.send(now, now);
    }

    private void raise(String ruleId, String area, int workers, int measured, int limit) {
        Rule rule = rules.rules().stream().filter(r -> r.id().equals(ruleId)).findFirst().orElseThrow();
        var now = Inbox.clock.atZone(zone).toInstant();
        for (int i = 0; i < workers; i++) {
            store.save(new Finding(rule, "made-up", "W-made-up-" + ++worker, area, Inbox.clock.toLocalDate(), BigDecimal.valueOf(measured + i),
                    BigDecimal.valueOf(limit), now, Map.of()), now);
        }
    }

    private String html() {
        String next = CLOCK.format(Inbox.clock.plusHours(12));
        StringBuilder page = new StringBuilder("""
                <!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
                <title>FieldWatch mail demo</title><style>
                body{font:16px/1.5 system-ui,sans-serif;max-width:760px;margin:24px auto;padding:0 16px;background:#eee;color:#0b0c0c}
                h1{font-size:26px;margin:0;color:#0b4b66} form{display:inline} .bar,article{background:#fff;border:1px solid #d6d5d4;border-radius:4px;padding:16px;margin:16px 0}
                button{font:inherit;padding:8px 14px;border:1px solid #c84c0e;border-radius:4px;background:#fff;color:#a33d0a;cursor:pointer}
                button.go{background:#c84c0e;color:#fff} h2{font-size:18px;margin:0 0 4px} small{color:#505a5f}
                iframe{width:100%;height:1350px;border:1px solid #d6d5d4;margin-top:12px}
                </style><h1>FieldWatch mails</h1>
                <p>Demo with made-up flags. This page stands in for the mail service, so nothing is really sent.</p>
                <div class="bar"><p>Clock: <b>""").append(CLOCK.format(Inbox.clock)).append("</b> (India)</p>")
                .append("<form method=post action=/next><button class=go>Go to ").append(next).append("</button></form> ")
                .append("<form method=post action=/live><button class=go>Show it live: new flags come in</button></form> ")
                .append("<form method=post action=/again><button>Start over</button></form></div>");
        if (left > 0) page.append("<meta http-equiv=refresh content=5><p>Live for ").append(left).append(" more seconds. This page refreshes by itself.</p>");
        if (Inbox.MAILS.isEmpty()) page.append("<p>No mail yet.</p>");
        for (Mail m : Inbox.MAILS) {
            String mail = "<base target=\"_blank\"><style>body{font:14px/1.5 Arial,sans-serif;color:#222}</style>" + m.body(); // about as Gmail shows it
            page.append("<article><h2>").append(HtmlUtils.htmlEscape(m.subject())).append("</h2><small>To ").append(m.to()).append(" · ")
                    .append(CLOCK.format(m.at())).append("</small><iframe title=\"").append(HtmlUtils.htmlEscape(m.subject()))
                    .append("\" srcdoc=\"").append(HtmlUtils.htmlEscape(mail)).append("\"></iframe></article>");
        }
        return page.append("</html>").toString();
    }
}
