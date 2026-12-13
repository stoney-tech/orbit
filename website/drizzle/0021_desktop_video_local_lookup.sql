ALTER TABLE `orbit_video_jobs` ADD `source_mode` text DEFAULT 'website' NOT NULL;--> statement-breakpoint
ALTER TABLE `orbit_video_jobs` ADD `lookup` text;--> statement-breakpoint
ALTER TABLE `orbit_video_jobs` ADD `failure_code` text;--> statement-breakpoint
ALTER TABLE `orbit_video_workers` ADD `local_torbox` integer DEFAULT 0 NOT NULL;