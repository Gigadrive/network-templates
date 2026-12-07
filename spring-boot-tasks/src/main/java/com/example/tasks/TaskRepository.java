package com.example.tasks;

import com.example.tasks.db.Database;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Repository;

@Repository
public class TaskRepository {

    /**
     * A Dockerfile build cannot reach the database, so the table is created on the first query
     * each copy of the app makes. Both statements do nothing once the table exists.
     */
    private static final String SCHEMA = """
            CREATE TABLE IF NOT EXISTS tasks (
              id INTEGER PRIMARY KEY,
              title TEXT NOT NULL,
              notes TEXT NOT NULL DEFAULT '',
              assignee TEXT NOT NULL DEFAULT '',
              status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
              priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high', 'normal', 'low')),
              due TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS tasks_status ON tasks (status);
            """;

    /** High priority first, then the nearest due date, then the oldest. */
    private static final String ORDER =
            " ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, due IS NULL, due, id";

    private final Database db;
    private volatile boolean schemaReady;

    public TaskRepository(Database db) {
        this.db = db;
    }

    public List<Task> list(Task.Status status, String assignee) {
        StringBuilder sql = new StringBuilder("SELECT * FROM tasks WHERE 1 = 1");
        List<Object> args = new ArrayList<>();
        if (status != null) {
            sql.append(" AND status = ?");
            args.add(status.name());
        }
        if (assignee != null && !assignee.isBlank()) {
            sql.append(" AND assignee = ?");
            args.add(assignee);
        }
        return query(sql + ORDER, args.toArray()).stream().map(Task::fromRow).toList();
    }

    public List<String> assignees() {
        return query("SELECT DISTINCT assignee FROM tasks WHERE assignee <> '' ORDER BY assignee COLLATE NOCASE")
                .stream()
                .map(row -> (String) row.get("assignee"))
                .toList();
    }

    public Optional<Task> find(long id) {
        return query("SELECT * FROM tasks WHERE id = ?", id).stream().findFirst().map(Task::fromRow);
    }

    public Task create(TaskInput input) {
        Map<String, Object> columns = input.columns(true);
        String now = Instant.now().toString();
        columns.put("created_at", now);
        columns.put("updated_at", now);
        String names = String.join(", ", columns.keySet());
        String marks = String.join(", ", columns.keySet().stream().map(name -> "?").toList());
        return Task.fromRow(query("INSERT INTO tasks (" + names + ") VALUES (" + marks + ") RETURNING *",
                columns.values().toArray()).getFirst());
    }

    /** Applies the fields the input names, and returns the task, or nothing when it does not exist. */
    public Optional<Task> update(long id, TaskInput input) {
        Map<String, Object> columns = input.columns(false);
        if (columns.isEmpty()) {
            return find(id);
        }
        columns.put("updated_at", Instant.now().toString());
        // Column names come from TaskInput.columns, never from the request.
        String set = String.join(", ", columns.keySet().stream().map(name -> name + " = ?").toList());
        List<Object> args = new ArrayList<>(columns.values());
        args.add(id);
        return query("UPDATE tasks SET " + set + " WHERE id = ? RETURNING *", args.toArray())
                .stream().findFirst().map(Task::fromRow);
    }

    public boolean delete(long id) {
        return !query("DELETE FROM tasks WHERE id = ? RETURNING id", id).isEmpty();
    }

    private List<Map<String, Object>> query(String sql, Object... args) {
        if (!schemaReady) {
            synchronized (this) {
                if (!schemaReady) {
                    db.script(SCHEMA);
                    schemaReady = true;
                }
            }
        }
        return db.query(sql, args);
    }
}
