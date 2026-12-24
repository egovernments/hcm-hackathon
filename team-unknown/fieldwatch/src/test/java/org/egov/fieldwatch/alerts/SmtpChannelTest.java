package org.egov.fieldwatch.alerts;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import org.egov.fieldwatch.auth.DemoProperties;
import org.egov.fieldwatch.config.FieldWatchProperties;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.kafka.KafkaException;

/** Against a small mail server on this computer that writes down what it is told. */
class SmtpChannelTest {
    private final List<String> heard = new CopyOnWriteArrayList<>();
    private ServerSocket server;

    @BeforeEach
    void start() throws IOException {
        server = new ServerSocket(0, 5, InetAddress.getLoopbackAddress());
        Thread listener = new Thread(() -> {
            while (!server.isClosed()) {
                try (Socket call = server.accept()) {
                    answer(call);
                } catch (IOException e) {
                    return; // closed
                }
            }
        });
        listener.setDaemon(true);
        listener.start();
    }

    @AfterEach
    void stop() throws IOException {
        server.close();
    }

    private void answer(Socket call) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(call.getInputStream(), StandardCharsets.UTF_8));
        PrintWriter out = new PrintWriter(call.getOutputStream(), true, StandardCharsets.UTF_8);
        out.print("220 test\r\n");
        out.flush();
        boolean data = false;
        for (String line = in.readLine(); line != null; line = in.readLine()) {
            heard.add(line);
            if (data && !line.equals(".")) continue;
            data = line.equals("DATA");
            out.print((data ? "354 go on" : line.equals("QUIT") ? "221 bye" : "250 ok") + "\r\n");
            out.flush();
        }
    }

    private SmtpChannel channel(boolean startTls, String demoInbox) {
        SmtpProperties settings = new SmtpProperties("127.0.0.1", server.getLocalPort(), "", "secret-word", "fw@example.org", startTls, Duration.ofSeconds(5));
        return new SmtpChannel(settings, new DemoProperties(true, "", demoInbox, List.of()), mock(FieldWatchProperties.class));
    }

    @Test
    void aFormattedEmailReachesItsReader() {
        channel(false, "").sendHtml("d@example.org", "Flags still open", "<p>Hello</p>");
        assertThat(heard).contains("RCPT TO:<d@example.org>", "Subject: Flags still open", "<p>Hello</p>").anyMatch(l -> l.startsWith("MAIL FROM:<fw@example.org>"))
                .anyMatch(l -> l.startsWith("Content-Type: text/html"));
    }

    @Test
    void theMadeUpSupervisorsShareOneInboxAndTheSubjectSaysWhoItIsFor() {
        channel(false, "team@example.org").send("district_1@example.invalid", "Please check", "Hello");
        assertThat(heard).contains("RCPT TO:<team@example.org>", "Subject: [district_1] Please check");
    }

    @Test
    void withoutThatInboxNothingGoesToAMadeUpAddress() {
        channel(false, "").send("district_1@example.invalid", "Please check", "Hello");
        assertThat(heard).isEmpty();
    }

    @Test
    void aServerWithoutEncryptionGetsNoEmailAndItIsTriedAgainLater() {
        assertThatThrownBy(() -> channel(true, "").send("d@example.org", "Please check", "Hello")).isInstanceOf(KafkaException.class);
        assertThat(heard).noneMatch(l -> l.startsWith("MAIL FROM"));
    }

    @Test
    void itIsOnlyThereWithAHostAndNeverPrintsThePassword() {
        SmtpProperties settings = new SmtpProperties("127.0.0.1", 587, "u", "secret-word", "fw@example.org", true, Duration.ofSeconds(5));
        assertThat(settings.toString()).doesNotContain("secret-word");
        ApplicationContextRunner app = new ApplicationContextRunner().withBean(SmtpProperties.class, () -> settings)
                .withBean(DemoProperties.class, () -> new DemoProperties(false, "", "", List.of()))
                .withBean(FieldWatchProperties.class, () -> mock(FieldWatchProperties.class)).withUserConfiguration(SmtpChannel.class);
        app.withPropertyValues("fieldwatch.smtp.host=").run(context -> assertThat(context).doesNotHaveBean(SmtpChannel.class));
        app.withPropertyValues("fieldwatch.smtp.host=mail.example.org").run(context -> assertThat(context).hasSingleBean(SmtpChannel.class));
    }
}
