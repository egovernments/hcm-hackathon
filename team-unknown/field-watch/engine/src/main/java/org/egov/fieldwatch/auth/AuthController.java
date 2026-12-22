package org.egov.fieldwatch.auth;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.security.SecurityRequirements;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import org.egov.fieldwatch.api.Dto;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Tag(name = "0. Sign-in")
class AuthController {
    record LoginRequest(@NotBlank @Size(max = 64) String userId, @NotBlank @Size(max = 200) String password) {}

    record LoginResponse(String token, String userId, Instant expiresAt, List<String> areas) {}

    record Me(String userId, List<String> areas) {}

    private final UserDirectory users;
    private final SessionStore sessions;
    private final Assignments assignments;

    AuthController(UserDirectory users, SessionStore sessions, Assignments assignments) {
        this.users = users;
        this.sessions = sessions;
        this.assignments = assignments;
    }

    @PostMapping(SignInFilter.LOGIN)
    @SecurityRequirements
    @Operation(summary = "Sign in. Send the returned token as \"Authorization: Bearer token\" on every other call")
    ResponseEntity<?> login(@Valid @RequestBody LoginRequest request) {
        String userId = request.userId();
        if (sessions.isLockedOut(userId)) {
            return failure(HttpStatus.TOO_MANY_REQUESTS, "TOO_MANY_ATTEMPTS", "Too many wrong passwords. Try again later.");
        }
        if (!users.passwordMatches(userId, request.password())) {
            // Only known users are counted, so made-up user ids cannot fill memory.
            if (users.exists(userId)) sessions.recordFailure(userId);
            return failure(HttpStatus.UNAUTHORIZED, "SIGN_IN_FAILED", "The user id or password is wrong.");
        }
        sessions.clearFailures(userId);
        SessionStore.Issued issued = sessions.open(userId);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new LoginResponse(issued.token(), userId, issued.expiresAt(), new Viewer(userId, assignments.of(userId)).areas()));
    }

    @PostMapping("/api/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Sign out. The token stops working at once")
    void logout(HttpServletRequest request) {
        SignInFilter.token(request).ifPresent(sessions::close);
    }

    @GetMapping("/api/me")
    @Operation(summary = "Who is signed in, and which areas they see")
    Me me(@Parameter(hidden = true) @RequestAttribute(Viewer.ATTRIBUTE) Viewer viewer) {
        return new Me(viewer.userId(), viewer.areas());
    }

    private static ResponseEntity<Dto.ErrorBody> failure(HttpStatus status, String code, String message) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(new Dto.ErrorBody(code, message, List.of()));
    }
}
