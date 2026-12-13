CREATE TABLE `orbit_user_access` (
	`user_id` text PRIMARY KEY NOT NULL,
	`blocked` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `orbit_users`(`id`) ON UPDATE no action ON DELETE no action
);
