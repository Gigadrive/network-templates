package com.example.tasks;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * A task as a form or the API sends it. Every field is optional here: a new task needs a title,
 * and a change only touches the fields it names. An empty {@code due} clears the date.
 */
public record TaskInput(String title, String notes, String assignee, String status, String priority, String due) {

    static final int MAX_TITLE = 200;
    static final int MAX_NOTES = 5000;
    static final int MAX_ASSIGNEE = 80;

    /** The checked, normalized columns to write, or an {@link IllegalArgumentException} that says what is wrong. */
    Map<String, Object> columns(boolean creating) {
        Map<String, Object> columns = new LinkedHashMap<>();
        if (title != null || creating) {
            String value = singleLine(title);
            if (value.isEmpty()) {
                throw new IllegalArgumentException("Give the task a title.");
            }
            columns.put("title", limit(value, MAX_TITLE, "The title"));
        }
        if (notes != null) {
            columns.put("notes", limit(notes.strip().replace("\r\n", "\n"), MAX_NOTES, "The notes"));
        }
        if (assignee != null) {
            columns.put("assignee", limit(singleLine(assignee), MAX_ASSIGNEE, "The name"));
        }
        if (status != null) {
            columns.put("status", parse(Task.Status.class, status, "Status", "todo, doing or done").name());
        }
        if (priority != null) {
            columns.put("priority", parse(Task.Priority.class, priority, "Priority", "high, normal or low").name());
        }
        if (due != null) {
            String value = due.strip();
            try {
                columns.put("due", value.isEmpty() ? null : LocalDate.parse(value).toString());
            } catch (DateTimeParseException e) {
                throw new IllegalArgumentException("The due date must look like 2026-12-31.");
            }
        }
        return columns;
    }

    private static String singleLine(String value) {
        return value == null ? "" : value.strip().replaceAll("\\s+", " ");
    }

    private static String limit(String value, int max, String what) {
        if (value.length() > max) {
            throw new IllegalArgumentException(what + " can be at most " + max + " characters.");
        }
        return value;
    }

    private static <E extends Enum<E>> E parse(Class<E> type, String value, String what, String allowed) {
        try {
            return Enum.valueOf(type, value.strip().toLowerCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException(what + " must be one of " + allowed + ".");
        }
    }
}
