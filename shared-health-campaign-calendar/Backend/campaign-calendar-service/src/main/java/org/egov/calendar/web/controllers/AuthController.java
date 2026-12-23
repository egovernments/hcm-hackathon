package org.egov.calendar.web.controllers;

import lombok.RequiredArgsConstructor;
import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.repository.UserRepository.User;
import org.egov.calendar.service.ResponseInfoFactory;
import org.egov.calendar.service.auth.AuthService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Google sign-in for external partners (not for HCM / DIGIT users). The partner app gets an ID token from Google's
 * sign-in button and sends it here once; the answer's token goes in "Authorization: Bearer ..." from then on.
 */
@RestController
@RequestMapping("/v1/auth")
@RequiredArgsConstructor
public class AuthController {

    private final AuthService auth;

    /** {"idToken": "&lt;Google ID token&gt;"} */
    @PostMapping(value = "/google", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> google(@RequestBody(required = false) Map<String, Object> body) {
        Object token = body == null ? null : body.get("idToken");
        if (!(token instanceof String s) || s.isBlank()) {
            throw new CustomException(ErrorCodes.GOOGLE_TOKEN_INVALID, "idToken (the Google ID token) is required");
        }
        AuthService.SignedIn in = auth.signIn(s);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ResponseInfo", ResponseInfoFactory.create(null, true));
        out.put("token", in.token().token());
        out.put("tokenType", "Bearer");
        out.put("expiresAt", in.token().expiresAt());
        out.put("User", view(in.user()));
        return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL, "no-store").body(out);
    }

    /** Who is signed in. */
    @GetMapping(value = "/me", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> me(@RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        return ResponseEntity.ok(Map.of("ResponseInfo", ResponseInfoFactory.create(null, true),
                "User", view(auth.required(authorization))));
    }

    /**
     * Updates the partner's profile: {"organisation": "Helping Hands", "organisationType": "NGO", "uses": ["ADD", "SEE"]}
     * (any of them; a field left out is kept).
     * The organisation is used as the organisation of their campaigns.
     */
    @PostMapping(value = "/me", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Map<String, Object>> update(@RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
                                                      @RequestBody(required = false) Map<String, Object> body) {
        User user = auth.required(authorization);
        Object org = body == null ? null : body.get("organisation");
        Object type = body == null ? null : body.get("organisationType");
        Object uses = body == null ? null : body.get("uses");
        // a list of codes; a single code is read as a list of one; anything else is checked and refused
        java.util.List<String> useList = uses == null ? null : uses instanceof java.util.List<?> l
                ? l.stream().map(x -> x == null ? "" : String.valueOf(x)).toList() : java.util.List.of(String.valueOf(uses));
        return ResponseEntity.ok(Map.of("ResponseInfo", ResponseInfoFactory.create(null, true),
                "User", view(auth.updateProfile(user, org instanceof String s ? s : null, type instanceof String t ? t : null,
                        useList))));
    }

    /** The partner's own details; only they see their email here. */
    static Map<String, Object> view(User u) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", u.id().toString());
        m.put("email", u.email());
        m.put("name", u.name());
        m.put("organisation", u.organisation());
        m.put("organisationType", u.organisationType());
        m.put("uses", u.uses());
        return m;
    }
}
