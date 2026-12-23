package org.egov.calendar.service.auth;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.PartnerLogoRepository;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.audit.Actor;
import org.egov.calendar.service.audit.AuditLog;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * A partner's organisation logo, sent by the profile screens as a data URL ("data:image/png;base64,..."): PNG, JPG or
 * SVG, at most 512 KB. Stored in the calendar and shown with the partner's campaigns at {@link #url}.
 */
@Service
@RequiredArgsConstructor
public class PartnerLogoService {

    public static final int MAX_BYTES = 512 * 1024;
    private static final Pattern DATA_URL = Pattern.compile("^data:([a-zA-Z0-9.+/-]+)(;[^,]*)?,(.*)$", Pattern.DOTALL);
    private static final Map<String, String> TYPES = Map.of(
            "image/png", "image/png", "image/jpeg", "image/jpeg", "image/jpg", "image/jpeg", "image/svg+xml", "image/svg+xml");

    private final PartnerLogoRepository logos;
    private final AuditLog auditLog;

    /**
     * Sets the logo from a data URL, or removes it when the value is empty. Refused with 400 INVALID_LOGO when it is
     * not a PNG, JPG or SVG picture of at most 512 KB.
     */
    public void set(User user, String dataUrl) {
        boolean had = logos.find(user.id()).isPresent();
        if (dataUrl == null || dataUrl.isBlank()) {
            if (logos.delete(user.id())) {
                audit(user, had, "removed");
            }
            return;
        }
        Matcher m = DATA_URL.matcher(dataUrl.trim());
        if (!m.matches()) {
            throw invalid("logo must be a data URL: data:image/png;base64,...");
        }
        String type = TYPES.get(m.group(1).toLowerCase(Locale.ROOT));
        if (type == null) {
            throw invalid("The logo must be a PNG, JPG or SVG picture");
        }
        String params = m.group(2) == null ? "" : m.group(2).toLowerCase(Locale.ROOT);
        String payload = m.group(3);
        if (payload.length() > MAX_BYTES * 4 / 3 + 8) {
            throw invalid("The logo is larger than 512 KB");
        }
        byte[] data;
        try {
            data = params.contains(";base64") ? Base64.getMimeDecoder().decode(payload)
                    : java.net.URLDecoder.decode(payload, StandardCharsets.UTF_8).getBytes(StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            throw invalid("The logo could not be read: its base64 is broken");
        }
        if (data.length == 0 || data.length > MAX_BYTES) {
            throw invalid(data.length == 0 ? "The logo is empty" : "The logo is larger than 512 KB");
        }
        if (!looksLike(type, data)) {
            throw invalid("The file is not the picture its type says (" + type + ")");
        }
        logos.save(user.id(), type, data, System.currentTimeMillis());
        audit(user, had, type);
    }

    /** Where the logo is shown: a path of this service, changing when the logo changes; null without a logo. */
    public String url(UUID userId) {
        return logos.find(userId).map(l -> path(userId, l.updatedTime())).orElse(null);
    }

    /**
     * The logo path of each of these campaigns, by campaign id. Only campaigns of the partner's own organisation have
     * one: a partner can also add other organisations' campaigns (from a file), and those never carry this logo.
     */
    public Map<UUID, String> urlsOf(Collection<StoredCampaign> campaigns) {
        Map<UUID, PartnerLogoRepository.Owner> owners = logos.owners(
                campaigns.stream().map(StoredCampaign::getCreatedBy).filter(Objects::nonNull).toList());
        Map<UUID, String> out = new HashMap<>();
        for (StoredCampaign c : campaigns) {
            PartnerLogoRepository.Owner o = c.getCreatedBy() == null ? null : owners.get(c.getCreatedBy());
            if (o != null && sameOrganisation(o.organisation(), c.getOrganisationName())) {
                out.put(c.getId(), path(c.getCreatedBy(), o.updatedTime()));
            }
        }
        return out;
    }

    private static boolean sameOrganisation(String a, String b) {
        return a != null && b != null && !a.isBlank() && a.trim().equalsIgnoreCase(b.trim());
    }

    public static String path(UUID userId, long updatedTime) {
        return "/v1/partners/" + userId + "/logo?v=" + updatedTime;
    }

    /** The first bytes match the type: PNG and JPG by their signature, SVG by an svg element near the start. */
    static boolean looksLike(String type, byte[] d) {
        return switch (type) {
            case "image/png" -> d.length > 8 && (d[0] & 0xff) == 0x89 && d[1] == 'P' && d[2] == 'N' && d[3] == 'G';
            case "image/jpeg" -> d.length > 3 && (d[0] & 0xff) == 0xff && (d[1] & 0xff) == 0xd8 && (d[2] & 0xff) == 0xff;
            case "image/svg+xml" -> {
                String head = new String(d, 0, Math.min(d.length, 2048), StandardCharsets.UTF_8).toLowerCase(Locale.ROOT);
                yield head.contains("<svg");
            }
            default -> false;
        };
    }

    private void audit(User user, boolean had, String now) {
        Map<String, Object> changes = new LinkedHashMap<>();
        changes.put("logo", Map.of("from", had ? "set" : "none", "to", now.equals("removed") ? "none" : now));
        auditLog.record(AuditLog.PARTNER_USER, user.id().toString(), AuditLog.UPDATED, changes,
                Actor.partner(user.id(), null), null, null);
    }

    private static CustomException invalid(String message) {
        return new CustomException(ErrorCodes.INVALID_LOGO, message);
    }
}
