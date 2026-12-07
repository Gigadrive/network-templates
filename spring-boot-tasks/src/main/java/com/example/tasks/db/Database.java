package com.example.tasks.db;

import java.util.List;
import java.util.Map;

/**
 * The few things the app asks of its SQLite database. Deployed, every call is an HTTPS request to
 * the platform's database ({@link HranaDatabase}); on your machine it can be a local file
 * ({@link SqliteFileDatabase}).
 */
public interface Database {

    /**
     * Runs one statement with {@code ?} placeholders and returns its rows, each a map from column
     * name to a Long, Double, String, byte[] or null. Use RETURNING to get rows from a write.
     */
    List<Map<String, Object>> query(String sql, Object... args);

    /** Runs several statements separated by semicolons, without arguments. */
    void script(String sql);
}
