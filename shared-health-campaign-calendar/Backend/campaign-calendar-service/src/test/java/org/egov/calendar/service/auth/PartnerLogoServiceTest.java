package org.egov.calendar.service.auth;

import org.egov.calendar.domain.StoredCampaign;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.PartnerLogoRepository;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.audit.AuditLog;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** A partner's logo from the profile screens: a data URL of a PNG, JPG or SVG of at most 512 KB. */
class PartnerLogoServiceTest {

    private static final User PARTNER = new User(UUID.randomUUID(), "sub", "p@example.org", "Partner", "Org", 1L, 1L);
    private static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d};
    private static final byte[] JPG = {(byte) 0xff, (byte) 0xd8, (byte) 0xff, (byte) 0xe0, 0, 0x10};

    private final PartnerLogoRepository repo = mock(PartnerLogoRepository.class);
    private final AuditLog auditLog = mock(AuditLog.class);
    private final PartnerLogoService service = new PartnerLogoService(repo, auditLog);

    private static String dataUrl(String type, byte[] bytes) {
        return "data:" + type + ";base64," + Base64.getEncoder().encodeToString(bytes);
    }

    @Test
    void pngJpgAndSvgAreStoredAsTheyAre() {
        when(repo.find(PARTNER.id())).thenReturn(Optional.empty());
        service.set(PARTNER, dataUrl("image/png", PNG));
        verify(repo).save(eq(PARTNER.id()), eq("image/png"), eq(PNG), anyLong());

        service.set(PARTNER, dataUrl("image/jpeg", JPG));
        verify(repo).save(eq(PARTNER.id()), eq("image/jpeg"), eq(JPG), anyLong());

        byte[] svg = "<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\"/>".getBytes(StandardCharsets.UTF_8);
        service.set(PARTNER, dataUrl("image/svg+xml", svg));
        verify(repo).save(eq(PARTNER.id()), eq("image/svg+xml"), eq(svg), anyLong());
    }

    @SuppressWarnings("unchecked")
    @Test
    void aChangeIsAuditedWithoutThePicture() {
        when(repo.find(PARTNER.id())).thenReturn(Optional.empty());
        service.set(PARTNER, dataUrl("image/png", PNG));
        ArgumentCaptor<Map<String, Object>> changes = ArgumentCaptor.forClass(Map.class);
        verify(auditLog).record(eq(AuditLog.PARTNER_USER), eq(PARTNER.id().toString()), eq(AuditLog.UPDATED), changes.capture(),
                any(), any(), any());
        assertThat(changes.getValue()).containsEntry("logo", Map.of("from", "none", "to", "image/png"));
    }

    @Test
    void anEmptyValueRemovesIt() {
        when(repo.find(PARTNER.id())).thenReturn(Optional.of(new PartnerLogoRepository.Logo("image/png", PNG, 1L)));
        when(repo.delete(PARTNER.id())).thenReturn(true);
        service.set(PARTNER, "");
        verify(repo).delete(PARTNER.id());
        verify(repo, never()).save(any(), any(), any(), anyLong());
    }

    @Test
    void anythingElseIsRefused() {
        refused("not a data url", "data URL");
        refused(dataUrl("image/gif", PNG), "PNG, JPG or SVG");
        refused(dataUrl("image/png", JPG), "not the picture its type says");
        refused(dataUrl("image/svg+xml", "<html><script>alert(1)</script></html>".getBytes(StandardCharsets.UTF_8)),
                "not the picture its type says");
        refused("data:image/png;base64,@@@not-base64@@@", "base64");
        byte[] big = new byte[PartnerLogoService.MAX_BYTES + 1];
        System.arraycopy(PNG, 0, big, 0, PNG.length);
        refused(dataUrl("image/png", big), "512 KB");
        verify(repo, never()).save(any(), any(), any(), anyLong());
    }

    @Test
    void theLogoPathChangesWithTheLogo() {
        StoredCampaign own = campaign(PARTNER.id(), " org ");
        when(repo.owners(List.of(PARTNER.id()))).thenReturn(Map.of(PARTNER.id(), new PartnerLogoRepository.Owner(42L, "Org")));
        assertThat(service.urlsOf(List.of(own)))
                .containsExactly(Map.entry(own.getId(), "/v1/partners/" + PARTNER.id() + "/logo?v=42"));
    }

    /** One partner can add a whole file of other organisations' campaigns: those must not carry this partner's logo. */
    @Test
    void anotherOrganisationsCampaignNeverCarriesThePartnersLogo() {
        when(repo.owners(any())).thenReturn(Map.of(PARTNER.id(), new PartnerLogoRepository.Owner(42L, "Org")));
        assertThat(service.urlsOf(List.of(campaign(PARTNER.id(), "Another organisation"), campaign(PARTNER.id(), null),
                campaign(UUID.randomUUID(), "Org"), campaign(null, "Org")))).isEmpty();
    }

    private static StoredCampaign campaign(UUID createdBy, String organisation) {
        return StoredCampaign.builder().id(UUID.randomUUID()).createdBy(createdBy).organisationName(organisation).build();
    }

    private void refused(String value, String messagePart) {
        assertThatThrownBy(() -> service.set(PARTNER, value)).isInstanceOfSatisfying(CustomException.class, e -> {
            assertThat(e.getErrors()).containsKey(ErrorCodes.INVALID_LOGO);
            assertThat(e.getErrors().get(ErrorCodes.INVALID_LOGO)).contains(messagePart);
        });
    }
}
