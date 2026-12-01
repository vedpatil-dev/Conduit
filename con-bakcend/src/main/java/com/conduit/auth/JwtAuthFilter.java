package com.conduit.auth;

import com.conduit.run.SseEmitterService;
import com.conduit.storage.SqliteStorageService;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.lang.NonNull;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.List;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * JWT and single-use SSE ticket authentication filter.
 */
@Component
public class JwtAuthFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(JwtAuthFilter.class);
    private static final String AUTH_HEADER = "Authorization";
    private static final String BEARER_PREFIX = "Bearer ";
    private static final String USERS_PATH = "users";
    private static final Pattern STREAM_PATH_PATTERN = Pattern.compile("^/api/runs/([^/]+)/stream$");

    private final JwtService jwtService;
    private final SqliteStorageService storageService;
    private final SseEmitterService sseEmitterService;

    public JwtAuthFilter(
            JwtService jwtService,
            SqliteStorageService storageService,
            SseEmitterService sseEmitterService
    ) {
        this.jwtService = jwtService;
        this.storageService = storageService;
        this.sseEmitterService = sseEmitterService;
    }

    @Override
    protected void doFilterInternal(@NonNull HttpServletRequest request,
                                    @NonNull HttpServletResponse response,
                                    @NonNull FilterChain filterChain) throws ServletException, IOException {

        String authHeader = request.getHeader(AUTH_HEADER);
        if (authHeader != null && authHeader.startsWith(BEARER_PREFIX)) {
            authenticateBearer(authHeader.substring(BEARER_PREFIX.length()));
            filterChain.doFilter(request, response);
            return;
        }

        // Only allow query-string authentication on the SSE stream endpoint using a single-use ticket, never raw JWTs.
        // Prevents bearer tokens from leaking in URLs, server logs, and Referer headers across API routes.
        String path = getRequestPath(request);
        Matcher streamMatcher = STREAM_PATH_PATTERN.matcher(path);
        if ("GET".equalsIgnoreCase(request.getMethod()) && streamMatcher.matches()) {
            String ticketParam = request.getParameter("ticket");
            String runId = streamMatcher.group(1);
            sseEmitterService.consumeTicket(ticketParam, runId).ifPresent(ticket -> {
                List<SimpleGrantedAuthority> authorities = List.of(
                        new SimpleGrantedAuthority("ROLE_" + ticket.role())
                );
                UsernamePasswordAuthenticationToken authentication =
                        new UsernamePasswordAuthenticationToken(ticket.userId(), null, authorities);
                authentication.setDetails(ticket.username());
                SecurityContextHolder.getContext().setAuthentication(authentication);
            });
        }

        filterChain.doFilter(request, response);
    }

    private void authenticateBearer(String token) {
        if (token.isBlank()) {
            return;
        }

        try {
            Claims claims = jwtService.validateToken(token);

            // Don't authenticate with refresh tokens
            String type = claims.get("type", String.class);
            if ("refresh".equals(type)) {
                return;
            }

            String userId = jwtService.extractUserId(claims);
            String role = claims.get("role", String.class);
            String username = claims.getSubject();

            // Require valid userId and role claims and verify against the stored user's current tokenVersion.
            // Rejects malformed claims like ROLE_null and immediately invalidates access tokens after password/role changes or user deletion.
            if (userId == null || userId.isBlank() || role == null || role.isBlank()) {
                return;
            }

            Optional<User> storedUser = storageService.readList(USERS_PATH, User.class).stream()
                    .filter(u -> userId.equals(u.getId()))
                    .findFirst();
            if (storedUser.isEmpty()) {
                return;
            }

            int tokenVersion = jwtService.extractTokenVersion(claims);
            if (storedUser.get().getTokenVersion() != tokenVersion) {
                return;
            }

            List<SimpleGrantedAuthority> authorities = List.of(
                    new SimpleGrantedAuthority("ROLE_" + storedUser.get().getRole().name())
            );

            UsernamePasswordAuthenticationToken authentication =
                    new UsernamePasswordAuthenticationToken(userId, null, authorities);
            authentication.setDetails(username);
            SecurityContextHolder.getContext().setAuthentication(authentication);
        } catch (JwtException e) {
            log.debug("Invalid JWT token: {}", e.getMessage());
        }
    }

    @Override
    protected boolean shouldNotFilter(@NonNull HttpServletRequest request) {
        String path = getRequestPath(request);
        return path.startsWith("/api/auth/")
                || path.equals("/api/health")
                || path.startsWith("/api/webhooks/");
    }

    private static String getRequestPath(HttpServletRequest request) {
        // Fall back to requestURI when servletPath is empty (such as in Spring MockMvc tests without servlet mapping).
        // Ensures SSE stream ticket matching and filter exclusions behave identically in Tomcat and test harnesses.
        String servletPath = request.getServletPath();
        if (servletPath != null && !servletPath.isEmpty()) {
            return servletPath;
        }
        return request.getRequestURI();
    }
}
