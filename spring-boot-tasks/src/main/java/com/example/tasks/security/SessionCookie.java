package com.example.tasks.security;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;

/**
 * The signed-in state: a cookie holding the time it was issued and a signature over it. The
 * signing key comes from ADMIN_PASSWORD, so changing the password signs everyone out, and the
 * server refuses a cookie older than 30 days whatever the browser keeps.
 */
@Component
public class SessionCookie {

    static final Duration LIFETIME = Duration.ofDays(30);

    private final String password;
    private final boolean secure;
    private final String name;

    public SessionCookie(
            @Value("${ADMIN_PASSWORD:}") String password,
            @Value("${GIGADRIVE_DEPLOYMENT_ID:}") String deploymentId) {
        this.password = password;
        // Deployed apps are served over HTTPS, where the __Host- prefix makes the browser refuse
        // the cookie unless it is Secure, set for Path=/ and bound to this exact host.
        this.secure = !deploymentId.isEmpty();
        this.name = secure ? "__Host-tasks_session" : "tasks_session";
    }

    public boolean passwordSet() {
        return !password.isEmpty();
    }

    public boolean passwordMatches(String candidate) {
        return Secrets.matches(candidate, password);
    }

    public boolean secure() {
        return secure;
    }

    public ResponseCookie issue() {
        long issued = Instant.now().getEpochSecond();
        return cookie(issued + "." + signature(issued), LIFETIME);
    }

    public ResponseCookie clear() {
        return cookie("", Duration.ZERO);
    }

    public boolean valid(HttpServletRequest request) {
        if (!passwordSet() || request.getCookies() == null) {
            return false;
        }
        for (Cookie cookie : request.getCookies()) {
            if (name.equals(cookie.getName())) {
                return valid(cookie.getValue());
            }
        }
        return false;
    }

    private boolean valid(String value) {
        int dot = value.indexOf('.');
        if (dot < 1) {
            return false;
        }
        long issued;
        try {
            issued = Long.parseLong(value.substring(0, dot));
        } catch (NumberFormatException e) {
            return false;
        }
        long age = Instant.now().getEpochSecond() - issued;
        if (age < -60 || age > LIFETIME.toSeconds()) {
            return false;
        }
        return MessageDigest.isEqual(
                value.substring(dot + 1).getBytes(StandardCharsets.UTF_8),
                signature(issued).getBytes(StandardCharsets.UTF_8));
    }

    private String signature(long issued) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(Secrets.sha256("spring-boot-tasks:" + password), "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(Long.toString(issued).getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private ResponseCookie cookie(String value, Duration maxAge) {
        return ResponseCookie.from(name, value)
                .httpOnly(true)
                .secure(secure)
                .sameSite("Lax")
                .path("/")
                .maxAge(maxAge)
                .build();
    }
}
