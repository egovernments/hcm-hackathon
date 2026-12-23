package org.egov.calendar.service.connector;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.junit.jupiter.api.Test;

import java.net.InetAddress;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The platform address a partner gives is checked before anything is sent to it. */
class ConnectorAddressTest {

    private final CalendarProperties.Connectors settings = new CalendarProperties.Connectors();

    @Test
    void aPublicHttpsAddressIsKeptWithoutItsLastSlash() {
        settings.setAllowPrivateAddresses(true); // no name lookup in a unit test
        assertThat(ConnectorAddress.check(" https://play.im.dhis2.org/dev/ ", settings))
                .hasToString("https://play.im.dhis2.org/dev");
    }

    @Test
    void onlyHttpsUnlessHttpIsAllowed() {
        settings.setAllowPrivateAddresses(true);
        refused("http://dhis2.example.org", "https://");
        refused("ftp://dhis2.example.org", "https://");
        settings.setAllowHttp(true);
        assertThat(ConnectorAddress.check("http://dhis2.example.org", settings)).hasToString("http://dhis2.example.org");
    }

    @Test
    void noSignInQueryOrFragmentInTheAddress() {
        settings.setAllowPrivateAddresses(true);
        refused("https://admin:district@dhis2.example.org", "Connection.username");
        refused("https://dhis2.example.org/?x=1", "without ?");
        refused("https://dhis2.example.org/#a", "without ?");
        refused("", "required");
        refused("not a url at all", "not a web address");
        refused("dhis2.example.org", "https://");
    }

    @Test
    void thisMachineAndPrivateNetworksAreRefused() {
        refused("https://127.0.0.1", "private");
        refused("https://localhost:8080", "private");
        refused("https://10.0.0.5", "private");
        refused("https://192.168.1.10", "private");
        refused("https://169.254.169.254", "private"); // cloud metadata
        refused("https://[::1]", "private");
        refused("https://[fd00::1]", "private");
        refused("https://100.64.0.1", "private");
        refused("https://0.0.0.0", "private");
    }

    @Test
    void privateAddressesWhenAllowedForTesting() {
        settings.setAllowPrivateAddresses(true);
        settings.setAllowHttp(true);
        assertThat(ConnectorAddress.check("http://localhost:8085", settings)).hasToString("http://localhost:8085");
    }

    @Test
    void publicAddressesAreNotPrivate() throws Exception {
        assertThat(ConnectorAddress.isPrivate(InetAddress.getByName("8.8.8.8"))).isFalse();
        assertThat(ConnectorAddress.isPrivate(InetAddress.getByName("2001:4860:4860::8888"))).isFalse();
        assertThat(ConnectorAddress.isPrivate(InetAddress.getByName("::ffff:10.1.2.3"))).isTrue();
    }

    @Test
    void anAllowListIsRespected() {
        settings.setAllowPrivateAddresses(true);
        settings.setAllowedHosts(List.of("play.im.dhis2.org"));
        assertThat(ConnectorAddress.check("https://PLAY.im.dhis2.org/dev", settings)).isNotNull();
        refused("https://other.example.org", "does not connect to other.example.org");
    }

    private void refused(String url, String messagePart) {
        assertThatThrownBy(() -> ConnectorAddress.check(url, settings))
                .isInstanceOfSatisfying(CustomException.class, e -> {
                    assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_CONNECTION);
                    assertThat(e.getErrors().get(ErrorCodes.INVALID_CONNECTION)).contains(messagePart);
                });
    }
}
