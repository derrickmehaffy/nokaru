CREATE TABLE `my_foods` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`name` text NOT NULL,
	`brand` text,
	`servingSize` text NOT NULL,
	`kcalPerServing` integer NOT NULL,
	`proteinPerServing` real NOT NULL,
	`nutrients` text,
	`source` text NOT NULL,
	`lastUsedAt` text,
	`useCount` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `my_foods_documentId_unique` ON `my_foods` (`documentId`);--> statement-breakpoint
CREATE INDEX `my_foods_name_idx` ON `my_foods` (`name`);