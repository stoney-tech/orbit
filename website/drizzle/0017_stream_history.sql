ALTER TABLE `orbit_stream_items` ADD `playback_session` text;--> statement-breakpoint
ALTER TABLE `orbit_stream_items` ADD `playback_sequence` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `orbit_stream_items` ADD `dismissed` integer DEFAULT 0 NOT NULL;