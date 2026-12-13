CREATE TABLE `orbit_torbox_searches` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`device_id` text NOT NULL,
	`query` text NOT NULL,
	`cursor` text,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`result` text,
	`failure` text,
	FOREIGN KEY (`owner`) REFERENCES `orbit_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `orbit_torbox_search_device` ON `orbit_torbox_searches` (`owner`,`device_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `orbit_torbox_search_expiry` ON `orbit_torbox_searches` (`expires_at`);--> statement-breakpoint
ALTER TABLE `orbit_video_workers` ADD `torbox_search_seen` integer DEFAULT 0 NOT NULL;