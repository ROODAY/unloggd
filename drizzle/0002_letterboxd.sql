CREATE TABLE `match_decisions` (
	`user_id` integer NOT NULL,
	`movie_id` integer NOT NULL,
	`film_key` text NOT NULL,
	`same` integer NOT NULL,
	PRIMARY KEY(`user_id`, `movie_id`, `film_key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`movie_id`) REFERENCES `movies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_letterboxd_entries` (
	`id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`movie_id` integer,
	`source` text DEFAULT 'export' NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`title_key` text DEFAULT '' NOT NULL,
	`year` integer,
	`tmdb_id` integer,
	`uri` text,
	`watched_date` text,
	`rating` real,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`movie_id`) REFERENCES `movies`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_letterboxd_entries`("id", "user_id", "movie_id", "watched_date", "rating") SELECT "id", "user_id", "movie_id", "watched_date", "rating" FROM `letterboxd_entries`;--> statement-breakpoint
DROP TABLE `letterboxd_entries`;--> statement-breakpoint
ALTER TABLE `__new_letterboxd_entries` RENAME TO `letterboxd_entries`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `letterboxd_entries_movie` ON `letterboxd_entries` (`user_id`,`movie_id`);--> statement-breakpoint
ALTER TABLE `movies` ADD `runtime` integer;--> statement-breakpoint
ALTER TABLE `plex_watches` ADD `certain` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `rewatch_offers` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `letterboxd_user` text;--> statement-breakpoint
ALTER TABLE `settings` ADD `export_imported_at` integer;