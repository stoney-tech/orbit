CREATE TABLE `orbit_stream_watchlist` (
	`user_id` text NOT NULL,
	`item_key` text NOT NULL,
	`metadata` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `orbit_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stream_watchlist_identity` ON `orbit_stream_watchlist` (`user_id`,`item_key`);--> statement-breakpoint
CREATE INDEX `stream_watchlist_recent` ON `orbit_stream_watchlist` (`user_id`,`created_at`);