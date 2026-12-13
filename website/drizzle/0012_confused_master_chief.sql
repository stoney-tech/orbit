CREATE TABLE `orbit_user_themes` (
	`user_id` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `orbit_users`(`id`) ON UPDATE no action ON DELETE no action
);
