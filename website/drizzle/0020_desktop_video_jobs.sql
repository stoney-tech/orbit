CREATE TABLE `orbit_video_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`device_id` text NOT NULL,
	`reference` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`duration` real,
	`segment_count` integer DEFAULT 0 NOT NULL,
	`segment_seconds` real DEFAULT 0 NOT NULL,
	`segment_durations` text DEFAULT '[]' NOT NULL,
	`bytes` integer DEFAULT 0 NOT NULL,
	`failure` text,
	`cleaned` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `orbit_video_jobs_device` ON `orbit_video_jobs` (`owner`,`device_id`,`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `orbit_video_jobs_cleanup` ON `orbit_video_jobs` (`cleaned`,`expires_at`);--> statement-breakpoint
CREATE TABLE `orbit_video_workers` (
	`device_id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`seen` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `orbit_video_worker_activity` ON `orbit_video_workers` (`owner`,`seen`);