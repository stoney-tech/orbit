CREATE TABLE `public_play_counts` (
	`id` text PRIMARY KEY NOT NULL,
	`plays` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `public_play_receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL
);
