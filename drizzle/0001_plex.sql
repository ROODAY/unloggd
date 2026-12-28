CREATE TABLE `libraries` (
	`id` integer PRIMARY KEY NOT NULL,
	`server_id` integer NOT NULL,
	`key` text NOT NULL,
	`title` text NOT NULL,
	`included` integer NOT NULL,
	FOREIGN KEY (`server_id`) REFERENCES `plex_servers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `libraries_unique` ON `libraries` (`server_id`,`key`);--> statement-breakpoint
CREATE TABLE `login_attempts` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`pin_id` integer NOT NULL,
	`identity` text NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `plex_connections` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`identity` text NOT NULL,
	`token` text NOT NULL,
	`last_synced_at` integer,
	`error` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `plex_items` (
	`id` integer PRIMARY KEY NOT NULL,
	`library_id` integer NOT NULL,
	`rating_key` text NOT NULL,
	`movie_id` integer NOT NULL,
	`thumb` text,
	`rating` real,
	`last_viewed_at` integer,
	FOREIGN KEY (`library_id`) REFERENCES `libraries`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`movie_id`) REFERENCES `movies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plex_items_unique` ON `plex_items` (`library_id`,`rating_key`);--> statement-breakpoint
CREATE INDEX `plex_items_movie` ON `plex_items` (`movie_id`);--> statement-breakpoint
CREATE TABLE `plex_servers` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`machine_id` text NOT NULL,
	`name` text NOT NULL,
	`owned` integer NOT NULL,
	`uri` text,
	`token` text NOT NULL,
	`history_cursor` integer,
	`last_synced_at` integer,
	`error` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plex_servers_unique` ON `plex_servers` (`user_id`,`machine_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `movies` ADD `title_key` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `movies_tmdb` ON `movies` (`tmdb_id`);--> statement-breakpoint
CREATE INDEX `movies_imdb` ON `movies` (`imdb_id`);--> statement-breakpoint
CREATE INDEX `movies_title` ON `movies` (`title_key`,`year`);--> statement-breakpoint
ALTER TABLE `plex_watches` ADD `library_id` integer REFERENCES libraries(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `plex_watches` ADD `source_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `plex_watches_source` ON `plex_watches` (`user_id`,`source_key`);--> statement-breakpoint
ALTER TABLE `users` ADD `plex_id` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `users_plex_id_unique` ON `users` (`plex_id`);