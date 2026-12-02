CREATE TABLE `user_recipes` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`title` text NOT NULL,
	`summary` text,
	`ingredients` text NOT NULL,
	`steps` text NOT NULL,
	`servings` real NOT NULL,
	`prepMinutes` integer NOT NULL,
	`tags` text NOT NULL,
	`caloriesPerServing` integer,
	`proteinPerServing` real,
	`estimate` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_recipes_documentId_unique` ON `user_recipes` (`documentId`);