package com.example.tasks.web;

import com.example.tasks.Task;
import com.example.tasks.TaskInput;
import com.example.tasks.TaskRepository;
import jakarta.servlet.http.HttpServletResponse;
import java.util.Arrays;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.UriComponentsBuilder;

@Controller
class BoardController {

    record Column(Task.Status status, List<Task> tasks) {
    }

    private final TaskRepository tasks;

    BoardController(TaskRepository tasks) {
        this.tasks = tasks;
    }

    @GetMapping("/")
    String board(@RequestParam(required = false) String who, Model model) {
        return showBoard(who, new TaskInput(null, null, who, null, "normal", null), null, model);
    }

    @PostMapping("/tasks")
    String create(@ModelAttribute TaskInput input, @RequestParam(required = false) String who,
            Model model, HttpServletResponse response) {
        try {
            tasks.create(input);
            return "redirect:" + boardUrl(who);
        } catch (IllegalArgumentException e) {
            response.setStatus(HttpStatus.UNPROCESSABLE_CONTENT.value());
            return showBoard(who, input, e.getMessage(), model);
        }
    }

    @GetMapping("/tasks/{id}")
    String task(@PathVariable long id, Model model) {
        model.addAttribute("task", find(id));
        model.addAttribute("statuses", Task.Status.values());
        model.addAttribute("priorities", Task.Priority.values());
        return "task";
    }

    @PostMapping("/tasks/{id}")
    String update(@PathVariable long id, @ModelAttribute TaskInput input, Model model, HttpServletResponse response) {
        try {
            tasks.update(id, input).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
            return "redirect:/";
        } catch (IllegalArgumentException e) {
            response.setStatus(HttpStatus.UNPROCESSABLE_CONTENT.value());
            model.addAttribute("task", find(id));
            model.addAttribute("input", input);
            model.addAttribute("error", e.getMessage());
            model.addAttribute("statuses", Task.Status.values());
            model.addAttribute("priorities", Task.Priority.values());
            return "task";
        }
    }

    @PostMapping("/tasks/{id}/move")
    String move(@PathVariable long id, @RequestParam String status, @RequestParam(required = false) String who) {
        tasks.update(id, new TaskInput(null, null, null, status, null, null))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        return "redirect:" + boardUrl(who);
    }

    @PostMapping("/tasks/{id}/delete")
    String delete(@PathVariable long id) {
        tasks.delete(id);
        return "redirect:/";
    }

    private String showBoard(String who, TaskInput input, String error, Model model) {
        List<Task> all = tasks.list(null, who);
        model.addAttribute("columns", Arrays.stream(Task.Status.values())
                .map(status -> new Column(status, all.stream().filter(t -> t.status() == status).toList()))
                .toList());
        model.addAttribute("people", tasks.assignees());
        model.addAttribute("who", who == null || who.isBlank() ? null : who);
        model.addAttribute("input", input);
        model.addAttribute("priorities", Task.Priority.values());
        model.addAttribute("error", error);
        return "board";
    }

    private Task find(long id) {
        return tasks.find(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    }

    private static String boardUrl(String who) {
        return who == null || who.isBlank()
                ? "/"
                : UriComponentsBuilder.fromPath("/").queryParam("who", who).encode().build().toUriString();
    }
}
