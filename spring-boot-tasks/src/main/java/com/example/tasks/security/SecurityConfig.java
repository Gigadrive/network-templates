package com.example.tasks.security;

import jakarta.servlet.Filter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.security.web.authentication.session.NullAuthenticatedSessionStrategy;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.csrf.CsrfToken;

/**
 * Two filter chains. The JSON API under /api takes a bearer token and no cookies, so it needs no
 * CSRF protection. The pages take the session cookie, and every form post must come from this
 * site and carry Spring Security's CSRF token.
 *
 * Nothing is kept in server memory between requests: the app runs as several short-lived copies,
 * so the session and the CSRF token both live in cookies.
 */
@Configuration(proxyBeanMethods = false)
public class SecurityConfig {

    @Bean
    @Order(1)
    SecurityFilterChain api(HttpSecurity http, @Value("${API_TOKEN:}") String apiToken) {
        http.securityMatcher("/api/**")
                .csrf(csrf -> csrf.disable())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .requestCache(cache -> cache.disable())
                .logout(logout -> logout.disable())
                .addFilterBefore(filter((request, response) -> {
                    String header = request.getHeader(HttpHeaders.AUTHORIZATION);
                    if (header != null && header.startsWith("Bearer ")
                            && Secrets.matches(header.substring("Bearer ".length()).strip(), apiToken)) {
                        signIn("api");
                    }
                }), AnonymousAuthenticationFilter.class)
                .authorizeHttpRequests(auth -> auth.anyRequest().authenticated())
                .exceptionHandling(errors -> errors.authenticationEntryPoint((request, response, e) -> {
                    response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                    response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                    response.getWriter().write(apiToken.isEmpty()
                            ? "{\"error\":\"The API is off until API_TOKEN is set.\"}"
                            : "{\"error\":\"Send the API token as Authorization: Bearer <token>.\"}");
                }));
        return http.build();
    }

    /** The CSRF token lives in a cookie too; SignInController replaces it at each sign-in. */
    @Bean
    CookieCsrfTokenRepository csrfTokens(SessionCookie sessions) {
        CookieCsrfTokenRepository csrfTokens = new CookieCsrfTokenRepository();
        csrfTokens.setCookieName(sessions.secure() ? "__Host-tasks_csrf" : "tasks_csrf");
        csrfTokens.setCookieCustomizer(cookie -> cookie.secure(sessions.secure()).httpOnly(true).sameSite("Lax"));
        return csrfTokens;
    }

    @Bean
    @Order(2)
    SecurityFilterChain pages(HttpSecurity http, SessionCookie sessions, CookieCsrfTokenRepository csrfTokens) {
        http.sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .requestCache(cache -> cache.disable())
                .addFilterBefore(new CrossSiteRequestFilter(), CsrfFilter.class)
                .csrf(csrf -> csrf
                        .csrfTokenRepository(csrfTokens)
                        // Without a server session, Spring Security sees every signed-in request as
                        // a new sign-in and would replace the token each time, breaking forms open
                        // in a second tab.
                        .sessionAuthenticationStrategy(new NullAuthenticatedSessionStrategy()))
                // Writes the CSRF cookie before the page starts streaming, not halfway through it.
                .addFilterAfter(filter((request, response) -> {
                    if (request.getAttribute(CsrfToken.class.getName()) instanceof CsrfToken token) {
                        token.getToken();
                    }
                }), CsrfFilter.class)
                .addFilterBefore(filter((request, response) -> {
                    if (sessions.valid(request)) {
                        signIn("admin");
                    }
                }), AnonymousAuthenticationFilter.class)
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers("/login", "/app.css", "/favicon.svg", "/error").permitAll()
                        .anyRequest().authenticated())
                // A relative redirect: the app sits behind an HTTPS proxy and sees plain HTTP, so an
                // absolute URL built from the request would point at http://.
                .exceptionHandling(errors -> errors.authenticationEntryPoint(
                        (request, response, e) -> response.sendRedirect("/login")))
                .logout(logout -> logout
                        .addLogoutHandler((request, response, auth) ->
                                response.addHeader(HttpHeaders.SET_COOKIE, sessions.clear().toString()))
                        .logoutSuccessUrl("/login"));
        return http.build();
    }

    private static void signIn(String name) {
        SecurityContextHolder.getContext()
                .setAuthentication(UsernamePasswordAuthenticationToken.authenticated(name, null, List.of()));
    }

    private interface Step {
        void run(HttpServletRequest request, HttpServletResponse response);
    }

    private static Filter filter(Step step) {
        return (request, response, chain) -> {
            step.run((HttpServletRequest) request, (HttpServletResponse) response);
            chain.doFilter(request, response);
        };
    }
}
