CREATE TABLE `daily_usage` (
	`day` text PRIMARY KEY NOT NULL,
	`runs` integer DEFAULT 0 NOT NULL,
	`tokens` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `research` (
	`id` text PRIMARY KEY NOT NULL,
	`question` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`run_id` text,
	`report` text,
	`sources` text,
	`error` text,
	`tokens_used` integer DEFAULT 0 NOT NULL,
	`tokens_reserved` integer DEFAULT 0 NOT NULL,
	`web_vm_id` text,
	`python_vm_id` text,
	`created_at` integer NOT NULL,
	`finished_at` integer
);
--> statement-breakpoint
CREATE INDEX `research_created_at` ON `research` (`created_at`);--> statement-breakpoint
CREATE TABLE `wf_events` (
	`run_id` text NOT NULL,
	`seq` integer NOT NULL,
	`event_type` text NOT NULL,
	`correlation_id` text,
	`doc` text NOT NULL,
	PRIMARY KEY(`run_id`, `seq`)
);
--> statement-breakpoint
CREATE INDEX `wf_events_correlation` ON `wf_events` (`run_id`,`correlation_id`,`seq`);--> statement-breakpoint
CREATE TABLE `wf_hooks` (
	`hook_id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`token` text NOT NULL,
	`created_at` integer NOT NULL,
	`doc` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `wf_hooks_token` ON `wf_hooks` (`token`);--> statement-breakpoint
CREATE INDEX `wf_hooks_run` ON `wf_hooks` (`run_id`);--> statement-breakpoint
CREATE TABLE `wf_runs` (
	`run_id` text PRIMARY KEY NOT NULL,
	`workflow_name` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`doc` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `wf_runs_created_at` ON `wf_runs` (`created_at`,`run_id`);--> statement-breakpoint
CREATE TABLE `wf_steps` (
	`run_id` text NOT NULL,
	`step_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`doc` text NOT NULL,
	PRIMARY KEY(`run_id`, `step_id`)
);
--> statement-breakpoint
CREATE TABLE `wf_stream_chunks` (
	`run_id` text NOT NULL,
	`name` text NOT NULL,
	`idx` integer NOT NULL,
	`data` blob,
	`eof` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`run_id`, `name`, `idx`)
);
--> statement-breakpoint
CREATE TABLE `wf_waits` (
	`run_id` text NOT NULL,
	`correlation_id` text NOT NULL,
	`doc` text NOT NULL,
	PRIMARY KEY(`run_id`, `correlation_id`)
);
