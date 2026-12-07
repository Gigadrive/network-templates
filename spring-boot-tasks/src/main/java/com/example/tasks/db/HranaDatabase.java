package com.example.tasks.db;

import java.io.IOException;
import java.net.ConnectException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * A Gigadrive Network database over HTTPS. Each call is one POST to {@code /v2/pipeline}: the
 * statement, then a close, the same request {@code @libsql/client} sends. There is no JDBC driver
 * for this protocol, and it needs nothing beyond the JDK's HTTP client and Jackson.
 */
public class HranaDatabase implements Database {

    private final URI pipeline;
    private final String token;
    private final JsonMapper json;
    // HTTP/1.1 with kept-alive connections, as @libsql/client sends it. Java's default would try to
    // upgrade a plain http:// connection to HTTP/2 first, which libSQL servers do not answer.
    private final HttpClient http = HttpClient.newBuilder()
            .version(HttpClient.Version.HTTP_1_1)
            .connectTimeout(Duration.ofSeconds(5))
            .build();

    public HranaDatabase(String url, String token, JsonMapper json) {
        this.pipeline = URI.create(url.replaceAll("/+$", "") + "/v2/pipeline");
        this.token = token;
        this.json = json;
    }

    @Override
    public List<Map<String, Object>> query(String sql, Object... args) {
        ObjectNode stmt = json.createObjectNode().put("sql", sql);
        ArrayNode encoded = stmt.putArray("args");
        for (Object arg : args) {
            encoded.add(encode(arg));
        }
        ObjectNode request = json.createObjectNode().put("type", "execute");
        request.set("stmt", stmt);
        JsonNode result = send(request).path("result");

        List<String> columns = new ArrayList<>();
        for (JsonNode col : result.path("cols")) {
            columns.add(col.path("name").asString());
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (JsonNode row : result.path("rows")) {
            Map<String, Object> values = new LinkedHashMap<>();
            for (int i = 0; i < columns.size(); i++) {
                values.put(columns.get(i), decode(row.get(i)));
            }
            rows.add(values);
        }
        return rows;
    }

    @Override
    public void script(String sql) {
        send(json.createObjectNode().put("type", "sequence").put("sql", sql));
    }

    /** Sends one request and a close in one pipeline, and returns the request's response. */
    private JsonNode send(ObjectNode request) {
        ObjectNode body = json.createObjectNode();
        body.putNull("baton");
        body.putArray("requests").add(request).add(json.createObjectNode().put("type", "close"));

        HttpRequest http = HttpRequest.newBuilder(pipeline)
                .timeout(Duration.ofSeconds(30))
                .header("Authorization", "Bearer " + token)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)))
                .build();

        HttpResponse<String> response = post(http);
        if (response.statusCode() != 200) {
            throw new DatabaseException("The database answered HTTP " + response.statusCode() + ": "
                    + response.body());
        }
        JsonNode first = json.readTree(response.body()).path("results").path(0);
        if (!"ok".equals(first.path("type").asString())) {
            JsonNode error = first.path("error");
            throw new DatabaseException(error.path("code").asString("ERROR") + ": "
                    + error.path("message").asString("the statement failed"));
        }
        return first.path("response");
    }

    /**
     * Retries once when the connection could not be opened, which means the request never reached
     * the database. A request that failed after it was sent is not repeated, since it may have
     * written already.
     */
    private HttpResponse<String> post(HttpRequest request) {
        for (int attempt = 1; ; attempt++) {
            try {
                return http.send(request, HttpResponse.BodyHandlers.ofString());
            } catch (ConnectException | HttpConnectTimeoutException e) {
                if (attempt == 2) {
                    throw new DatabaseException("Could not reach the database", e);
                }
            } catch (IOException e) {
                throw new DatabaseException("The database request failed", e);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new DatabaseException("Interrupted while waiting for the database", e);
            }
        }
    }

    private ObjectNode encode(Object value) {
        ObjectNode node = json.createObjectNode();
        switch (value) {
            case null -> node.put("type", "null");
            // Integers travel as strings, so 64-bit values keep every digit.
            case Long l -> node.put("type", "integer").put("value", l.toString());
            case Integer i -> node.put("type", "integer").put("value", i.toString());
            case Boolean b -> node.put("type", "integer").put("value", b ? "1" : "0");
            case Double d -> node.put("type", "float").put("value", d);
            case byte[] bytes -> node.put("type", "blob").put("base64", Base64.getEncoder().encodeToString(bytes));
            default -> node.put("type", "text").put("value", value.toString());
        }
        return node;
    }

    private Object decode(JsonNode value) {
        return switch (value.path("type").asString()) {
            case "integer" -> Long.parseLong(value.path("value").asString());
            case "float" -> value.path("value").asDouble();
            case "text" -> value.path("value").asString();
            case "blob" -> Base64.getDecoder().decode(value.path("base64").asString());
            default -> null;
        };
    }
}
