package com.example.tasks;

import static org.hamcrest.Matchers.containsString;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.redirectedUrl;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
        "ADMIN_PASSWORD=test-password",
        "API_TOKEN=test-token",
        "GIGADRIVE_DATABASE_MAIN_URL=file:build/test-tasks.db",
})
@AutoConfigureMockMvc
class TasksApplicationTests {

    @Autowired
    MockMvc mvc;

    private Cookie signIn() throws Exception {
        return mvc.perform(post("/login").param("password", "test-password").with(csrf()))
                .andExpect(redirectedUrl("/"))
                .andReturn().getResponse().getCookie("tasks_session");
    }

    @Test
    void pagesNeedASession() throws Exception {
        mvc.perform(get("/")).andExpect(status().isFound()).andExpect(redirectedUrl("/login"));
        mvc.perform(get("/").cookie(new Cookie("tasks_session", "1.forged"))).andExpect(status().isFound());
    }

    @Test
    void wrongPasswordIsRefused() throws Exception {
        mvc.perform(post("/login").param("password", "nope").with(csrf())).andExpect(status().isUnauthorized());
    }

    @Test
    void formPostsNeedTheCsrfTokenAndThisSite() throws Exception {
        Cookie session = signIn();
        mvc.perform(post("/tasks").cookie(session).param("title", "x")).andExpect(status().isForbidden());
        mvc.perform(post("/tasks").cookie(session).param("title", "x").with(csrf())
                .header("Sec-Fetch-Site", "same-site")).andExpect(status().isForbidden());
        mvc.perform(post("/tasks").cookie(session).param("title", "x").with(csrf())
                .header("Origin", "https://other.gigadrive.app")).andExpect(status().isForbidden());
    }

    @Test
    void addAndShowATask() throws Exception {
        Cookie session = signIn();
        mvc.perform(post("/tasks").cookie(session).with(csrf())
                        .param("title", "Book the venue").param("assignee", "Lea").param("priority", "high"))
                .andExpect(redirectedUrl("/"));
        mvc.perform(get("/").cookie(session))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("Book the venue")));
        mvc.perform(post("/tasks").cookie(session).with(csrf()).param("title", "  "))
                .andExpect(status().isUnprocessableContent())
                .andExpect(content().string(containsString("Give the task a title.")));
    }

    @Test
    void apiNeedsTheToken() throws Exception {
        mvc.perform(get("/api/tasks")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/tasks").header("Authorization", "Bearer wrong")).andExpect(status().isUnauthorized());
    }

    @Test
    void apiCreatesChangesAndDeletes() throws Exception {
        String auth = "Bearer test-token";
        mvc.perform(post("/api/tasks").header("Authorization", auth).param("title", "form body"))
                .andExpect(status().isUnsupportedMediaType());
        mvc.perform(post("/api/tasks").header("Authorization", auth).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"x\",\"status\":\"later\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Status must be one of todo, doing or done."));
        mvc.perform(post("/api/tasks").header("Authorization", auth).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value(containsString("JSON object")));
        mvc.perform(get("/api/tasks/abc").header("Authorization", auth))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("A task id is a whole number."));

        String body = mvc.perform(post("/api/tasks").header("Authorization", auth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Ship it\",\"due\":\"2027-02-01\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.status").value("todo"))
                .andReturn().getResponse().getContentAsString();
        long id = Long.parseLong(body.replaceAll(".*\"id\":(\\d+).*", "$1"));

        mvc.perform(patch("/api/tasks/" + id).header("Authorization", auth).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"done\",\"due\":\"\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("done"))
                .andExpect(jsonPath("$.due").doesNotExist());
        mvc.perform(delete("/api/tasks/" + id).header("Authorization", auth)).andExpect(status().isNoContent());
        mvc.perform(get("/api/tasks/" + id).header("Authorization", auth)).andExpect(status().isNotFound());
    }

    @Test
    void signOutClearsTheCookie() throws Exception {
        Cookie session = signIn();
        mvc.perform(post("/logout").cookie(session).with(csrf()))
                .andExpect(redirectedUrl("/login"))
                .andExpect(header().string("Set-Cookie", containsString("tasks_session=;")));
    }
}
