package com.conduit.auth;

import com.conduit.config.ConduitProperties;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.Duration;
import java.util.Map;

/**
 * Authentication endpoints.
 */
@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private static final String REFRESH_TOKEN_COOKIE = "conduit_refresh_token";

    private final AuthService authService;
    private final JwtService jwtService;
    private final ConduitProperties properties;

    public AuthController(AuthService authService, JwtService jwtService, ConduitProperties properties) {
        this.authService = authService;
        this.jwtService = jwtService;
        this.properties = properties;
    }

    /**
     * POST /api/auth/login
     * Authenticate with username + password. Returns access token in body, refresh
     * token in HttpOnly cookie.
     */
    @PostMapping("/login")
    public ResponseEntity<?> login(
            @RequestBody AuthRequest request,
            HttpServletRequest httpRequest,
            HttpServletResponse response
    ) {
        try {
            AuthService.AuthResult result = authService.login(request);

            // Set refresh token as HttpOnly cookie
            setRefreshCookie(httpRequest, response, result.getRefreshToken(), result.isRememberMe());

            AuthResponse body = new AuthResponse(
                    result.getAccessToken(),
                    jwtService.getAccessTokenExpiresIn(),
                    new UserDTO(result.getUser()));

            return ResponseEntity.ok(body);
        } catch (AuthService.AuthException e) {
            return ResponseEntity.status(401).body(Map.of("error", e.getMessage()));
        }
    }

    /**
     * POST /api/auth/refresh
     * Issue a new access token and rotate the refresh token cookie.
     */
    @PostMapping("/refresh")
    public ResponseEntity<?> refresh(HttpServletRequest request, HttpServletResponse response) {
        String refreshToken = extractRefreshCookie(request);
        if (refreshToken == null) {
            return ResponseEntity.status(401).body(Map.of("error", "No refresh token"));
        }

        try {
            AuthService.AuthResult result = authService.refresh(refreshToken);

            // Issue the newly rotated refresh token in the HttpOnly cookie so the revoked old token cannot be reused.
            // Keeps active sessions alive while limiting replay windows if a cookie is leaked.
            setRefreshCookie(request, response, result.getRefreshToken(), result.isRememberMe());

            AuthResponse body = new AuthResponse(
                    result.getAccessToken(),
                    jwtService.getAccessTokenExpiresIn(),
                    new UserDTO(result.getUser()));

            return ResponseEntity.ok(body);
        } catch (AuthService.AuthException e) {
            clearRefreshCookie(request, response);
            return ResponseEntity.status(401).body(Map.of("error", e.getMessage()));
        }
    }

    /**
     * POST /api/auth/logout
     * Revoke the refresh token and clear the cookie.
     */
    @PostMapping("/logout")
    public ResponseEntity<?> logout(HttpServletRequest request, HttpServletResponse response) {
        String refreshToken = extractRefreshCookie(request);
        if (refreshToken != null) {
            authService.logout(refreshToken);
        }

        // Clear the cookie
        clearRefreshCookie(request, response);

        return ResponseEntity.ok(Map.of("message", "Logged out successfully"));
    }

    // --- Cookie helpers ---

    private void setRefreshCookie(HttpServletRequest request, HttpServletResponse response, String token, boolean rememberMe) {
        Duration maxAge = jwtService.getRefreshTokenDuration(rememberMe);

        // Derive the cookie Secure attribute from explicit config or request HTTPS status instead of hardcoding true.
        // Plain HTTP LAN/Docker setups can authenticate when cookieSecure=false while TLS deployments still enforce Secure cookies.
        boolean secure = properties.getCookieSecure() != null ? properties.getCookieSecure() : request.isSecure();

        ResponseCookie cookie = ResponseCookie.from(REFRESH_TOKEN_COOKIE, token)
                .httpOnly(true)
                .secure(secure)
                .path("/api/auth")
                .maxAge(maxAge)
                .sameSite("Strict")
                .build();

        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }

    private void clearRefreshCookie(HttpServletRequest request, HttpServletResponse response) {
        boolean secure = properties.getCookieSecure() != null ? properties.getCookieSecure() : request.isSecure();

        ResponseCookie cookie = ResponseCookie.from(REFRESH_TOKEN_COOKIE, "")
                .httpOnly(true)
                .secure(secure)
                .path("/api/auth")
                .maxAge(0)
                .sameSite("Strict")
                .build();

        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }

    private String extractRefreshCookie(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null)
            return null;

        for (Cookie cookie : cookies) {
            if (REFRESH_TOKEN_COOKIE.equals(cookie.getName())) {
                return cookie.getValue();
            }
        }
        return null;
    }
}
