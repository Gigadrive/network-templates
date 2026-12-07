package com.example.tasks.web;

import com.example.tasks.security.SessionCookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Duration;
import org.springframework.http.HttpHeaders;
import org.springframework.security.web.csrf.CsrfTokenRepository;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;

@Controller
class SignInController {

    private final SessionCookie sessions;
    private final CsrfTokenRepository csrfTokens;

    SignInController(SessionCookie sessions, CsrfTokenRepository csrfTokens) {
        this.sessions = sessions;
        this.csrfTokens = csrfTokens;
    }

    @GetMapping("/login")
    String form(HttpServletRequest request, Model model) {
        if (sessions.valid(request)) {
            return "redirect:/";
        }
        model.addAttribute("passwordSet", sessions.passwordSet());
        return "login";
    }

    @PostMapping("/login")
    String signIn(@RequestParam(defaultValue = "") String password, Model model,
            HttpServletRequest request, HttpServletResponse response) throws InterruptedException {
        if (sessions.passwordMatches(password)) {
            response.addHeader(HttpHeaders.SET_COOKIE, sessions.issue().toString());
            // A token from before sign-in is not reused after it; the next page gets a new one.
            csrfTokens.saveToken(null, request, response);
            return "redirect:/";
        }
        // Slows down guessing. Requests run on virtual threads, so the wait holds no server thread.
        Thread.sleep(Duration.ofSeconds(1));
        response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
        model.addAttribute("passwordSet", sessions.passwordSet());
        model.addAttribute("error", sessions.passwordSet()
                ? "That password is not right."
                : "Set ADMIN_PASSWORD first, then deploy again.");
        return "login";
    }
}
