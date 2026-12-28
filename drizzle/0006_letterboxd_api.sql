CREATE TABLE `letterboxd_connections` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`username` text NOT NULL,
	`access_token` text NOT NULL,
	`refresh_token` text,
	`expires_at` integer,
	`last_read_at` integer,
	`error` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `batch_items` ADD `error` text;--> statement-breakpoint
ALTER TABLE `batch_items` ADD `attempted_at` integer;--> statement-breakpoint
ALTER TABLE `batches` ADD `method` text DEFAULT 'file' NOT NULL;