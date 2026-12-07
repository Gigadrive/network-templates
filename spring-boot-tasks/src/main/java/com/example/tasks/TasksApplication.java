package com.example.tasks;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration;

// Sign-in is one password from ADMIN_PASSWORD (see security/), so Spring Security's generated
// user is left out.
@SpringBootApplication(exclude = UserDetailsServiceAutoConfiguration.class)
public class TasksApplication {

    public static void main(String[] args) {
        SpringApplication.run(TasksApplication.class, args);
    }
}
