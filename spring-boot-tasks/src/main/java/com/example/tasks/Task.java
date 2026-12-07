package com.example.tasks;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;

public record Task(
        long id,
        String title,
        String notes,
        String assignee,
        Status status,
        Priority priority,
        LocalDate due,
        Instant createdAt,
        Instant updatedAt) {

    public enum Status {
        todo("To do"), doing("In progress"), done("Done");

        private final String label;

        Status(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }

        public Status previous() {
            return this == todo ? null : values()[ordinal() - 1];
        }

        public Status next() {
            return this == done ? null : values()[ordinal() + 1];
        }
    }

    public enum Priority {
        high("High"), normal("Normal"), low("Low");

        private final String label;

        Priority(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    /** Past its due date and not done yet. */
    public boolean overdue() {
        return due != null && status != Status.done && due.isBefore(LocalDate.now());
    }

    static Task fromRow(Map<String, Object> row) {
        Object due = row.get("due");
        return new Task(
                (Long) row.get("id"),
                (String) row.get("title"),
                (String) row.get("notes"),
                (String) row.get("assignee"),
                Status.valueOf((String) row.get("status")),
                Priority.valueOf((String) row.get("priority")),
                due == null ? null : LocalDate.parse((String) due),
                Instant.parse((String) row.get("created_at")),
                Instant.parse((String) row.get("updated_at")));
    }
}
