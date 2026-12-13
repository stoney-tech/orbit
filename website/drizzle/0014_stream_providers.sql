CREATE TABLE `orbit_stream_providers` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`sealed_key` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `orbit_users`(`id`) ON UPDATE no action ON DELETE cascade
);
