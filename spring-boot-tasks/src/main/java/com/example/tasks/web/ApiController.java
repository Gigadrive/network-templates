package com.example.tasks.web;

import com.example.tasks.Task;
import com.example.tasks.TaskInput;
import com.example.tasks.TaskRepository;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

/** The same tasks as JSON, for scripts and other tools. Bodies are read only when sent as application/json. */
@RestController
@RequestMapping(path = "/api/tasks", produces = MediaType.APPLICATION_JSON_VALUE)
class ApiController {

    private final TaskRepository tasks;

    ApiController(TaskRepository tasks) {
        this.tasks = tasks;
    }

    @GetMapping
    Map<String, List<Task>> list(@RequestParam(required = false) String status,
            @RequestParam(required = false) String assignee) {
        Task.Status filter = null;
        if (status != null) {
            try {
                filter = Task.Status.valueOf(status.toLowerCase(Locale.ROOT));
            } catch (IllegalArgumentException e) {
                throw new IllegalArgumentException("status must be one of todo, doing or done.");
            }
        }
        return Map.of("tasks", tasks.list(filter, assignee));
    }

    @GetMapping("/{id}")
    ResponseEntity<?> get(@PathVariable long id) {
        return tasks.find(id).<ResponseEntity<?>>map(ResponseEntity::ok).orElseGet(() -> notFound(id));
    }

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<Task> create(@RequestBody TaskInput input) {
        return ResponseEntity.status(HttpStatus.CREATED).body(tasks.create(input));
    }

    @PatchMapping(path = "/{id}", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<?> update(@PathVariable long id, @RequestBody TaskInput input) {
        return tasks.update(id, input).<ResponseEntity<?>>map(ResponseEntity::ok).orElseGet(() -> notFound(id));
    }

    @DeleteMapping("/{id}")
    ResponseEntity<?> delete(@PathVariable long id) {
        return tasks.delete(id) ? ResponseEntity.noContent().build() : notFound(id);
    }

    @ExceptionHandler(IllegalArgumentException.class)
    ResponseEntity<Map<String, String>> invalid(IllegalArgumentException e) {
        return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<Map<String, String>> unreadable() {
        return ResponseEntity.badRequest().body(Map.of("error", "The body must be a JSON object, such as {\"title\": \"...\"}."));
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    ResponseEntity<Map<String, String>> badId() {
        return ResponseEntity.badRequest().body(Map.of("error", "A task id is a whole number."));
    }

    private static ResponseEntity<?> notFound(long id) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "No task with id " + id + "."));
    }
}
