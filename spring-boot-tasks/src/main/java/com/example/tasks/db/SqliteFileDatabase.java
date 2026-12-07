package com.example.tasks.db;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * A local SQLite file, for running the app on your machine without a token. One connection,
 * used by one request at a time, the way SQLite writes anyway.
 */
public class SqliteFileDatabase implements Database {

    private final String jdbcUrl;
    private Connection connection;

    /** @param url a {@code file:} URL as libSQL clients take it, such as {@code file:tasks.db} */
    public SqliteFileDatabase(String url) {
        this.jdbcUrl = "jdbc:sqlite:" + url.substring("file:".length());
    }

    @Override
    public synchronized List<Map<String, Object>> query(String sql, Object... args) {
        try (PreparedStatement statement = connection().prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) {
                statement.setObject(i + 1, args[i]);
            }
            List<Map<String, Object>> rows = new ArrayList<>();
            if (!statement.execute()) {
                return rows;
            }
            try (ResultSet results = statement.getResultSet()) {
                ResultSetMetaData meta = results.getMetaData();
                while (results.next()) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    for (int i = 1; i <= meta.getColumnCount(); i++) {
                        Object value = results.getObject(i);
                        // Match the HTTPS client: every integer is a Long.
                        row.put(meta.getColumnLabel(i), value instanceof Integer n ? Long.valueOf(n) : value);
                    }
                    rows.add(row);
                }
            }
            return rows;
        } catch (SQLException e) {
            throw new DatabaseException(e.getMessage(), e);
        }
    }

    @Override
    public synchronized void script(String sql) {
        try (Statement statement = connection().createStatement()) {
            statement.executeUpdate(sql);
        } catch (SQLException e) {
            throw new DatabaseException(e.getMessage(), e);
        }
    }

    private Connection connection() throws SQLException {
        if (connection == null) {
            connection = DriverManager.getConnection(jdbcUrl);
            try (Statement statement = connection.createStatement()) {
                // The hosted database enforces foreign keys; so does the local file.
                statement.execute("PRAGMA foreign_keys = ON");
            }
        }
        return connection;
    }
}
