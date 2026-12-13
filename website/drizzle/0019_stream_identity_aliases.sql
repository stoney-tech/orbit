CREATE TABLE `orbit_stream_identity_aliases` (
	`user_id` text NOT NULL,
	`alias_key` text NOT NULL,
	`canonical_key` text NOT NULL,
	`imdb_id` text NOT NULL,
	`metadata` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `orbit_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stream_identity_alias` ON `orbit_stream_identity_aliases` (`user_id`,`alias_key`);--> statement-breakpoint
CREATE INDEX `stream_identity_canonical` ON `orbit_stream_identity_aliases` (`user_id`,`canonical_key`);