CREATE TABLE `body_photos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`localDate` text NOT NULL,
	`pose` text NOT NULL,
	`file` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `body_photos_file_unique` ON `body_photos` (`file`);