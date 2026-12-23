package org.egov.calendar.service.connector;

import org.egov.calendar.config.CalendarProperties;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.springframework.util.StringUtils;

import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.util.Locale;

/**
 * Checks a platform address given by a partner before anything is sent to it: https only, no sign-in inside the
 * address, and never a private network or this machine, so the calendar cannot be used to reach places only it can
 * reach. Settings may relax this for testing.
 */
public final class ConnectorAddress {

    private ConnectorAddress() {
    }

    /** The address as the base for API calls (no trailing "/"), after the checks. */
    public static URI check(String url, CalendarProperties.Connectors settings) {
        if (!StringUtils.hasText(url) || url.trim().length() > 512) {
            throw invalid("Connection.url is required, for example https://play.im.dhis2.org/dev");
        }
        URI uri;
        try {
            uri = new URI(url.trim());
        } catch (URISyntaxException e) {
            throw invalid("Connection.url is not a web address");
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("https") && !(scheme.equals("http") && settings.isAllowHttp())) {
            throw invalid("Connection.url must start with https://");
        }
        if (uri.getRawUserInfo() != null) {
            throw invalid("Put the user name and password in Connection.username and Connection.password, not in the address");
        }
        String host = uri.getHost();
        if (!StringUtils.hasText(host)) {
            throw invalid("Connection.url has no server name");
        }
        if (uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw invalid("Connection.url must be the server's address only, without ? or #");
        }
        host = host.toLowerCase(Locale.ROOT);
        if (!settings.getAllowedHosts().isEmpty()
                && settings.getAllowedHosts().stream().map(h -> h.trim().toLowerCase(Locale.ROOT)).noneMatch(host::equals)) {
            throw invalid("This calendar does not connect to " + host);
        }
        if (!settings.isAllowPrivateAddresses()) {
            InetAddress[] addresses;
            try {
                addresses = InetAddress.getAllByName(host);
            } catch (UnknownHostException e) {
                throw new CustomException(ErrorCodes.CONNECTOR_UNREACHABLE, "No server is known by the name " + host,
                        org.springframework.http.HttpStatus.BAD_GATEWAY);
            }
            for (InetAddress a : addresses) {
                if (isPrivate(a)) {
                    throw invalid("The calendar does not connect to private networks or to itself");
                }
            }
        }
        String path = uri.getRawPath() == null ? "" : uri.getRawPath().replaceAll("/+$", "");
        return URI.create(scheme + "://" + uri.getRawAuthority() + path);
    }

    /** This machine, a private or shared network, link-local (cloud metadata) or multicast. */
    static boolean isPrivate(InetAddress a) {
        if (a.isAnyLocalAddress() || a.isLoopbackAddress() || a.isLinkLocalAddress() || a.isSiteLocalAddress()
                || a.isMulticastAddress()) {
            return true;
        }
        byte[] b = a.getAddress();
        if (a instanceof Inet4Address) {
            int first = b[0] & 0xff;
            int second = b[1] & 0xff;
            return first == 0 || (first == 100 && second >= 64 && second <= 127) // shared address space
                    || (first == 192 && second == 0 && (b[2] & 0xff) == 0) || first >= 240;
        }
        if (a instanceof Inet6Address) {
            int first = b[0] & 0xff;
            if ((first & 0xfe) == 0xfc) { // unique local fc00::/7
                return true;
            }
            boolean mapped = true; // ::ffff:a.b.c.d
            for (int i = 0; i < 10; i++) {
                mapped &= b[i] == 0;
            }
            if (mapped && (b[10] & 0xff) == 0xff && (b[11] & 0xff) == 0xff) {
                try {
                    return isPrivate(InetAddress.getByAddress(new byte[]{b[12], b[13], b[14], b[15]}));
                } catch (UnknownHostException e) {
                    return true;
                }
            }
        }
        return false;
    }

    private static CustomException invalid(String message) {
        return new CustomException(ErrorCodes.INVALID_CONNECTION, message);
    }
}
