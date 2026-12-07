package com.example.tasks.db;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
public class DatabaseConfig {

    /**
     * The {@code main} database from gigadrive.yaml. Deployed, the platform sets both variables;
     * on your machine the app falls back to a local file.
     */
    @Bean
    Database database(
            @Value("${GIGADRIVE_DATABASE_MAIN_URL:file:tasks.db}") String url,
            @Value("${GIGADRIVE_DATABASE_MAIN_TOKEN:}") String token,
            JsonMapper json) {
        if (url.startsWith("file:")) {
            return new SqliteFileDatabase(url);
        }
        return new HranaDatabase(url, token, json);
    }
}
