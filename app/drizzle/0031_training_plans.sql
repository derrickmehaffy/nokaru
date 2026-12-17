CREATE TABLE `training_plans` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`name` text NOT NULL,
	`source` text NOT NULL,
	`templateId` text,
	`weeks` integer NOT NULL,
	`days` text NOT NULL,
	`weekdays` text,
	`lighterWeeks` text NOT NULL,
	`weekSets` text NOT NULL,
	`active` integer NOT NULL,
	`revision` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `training_plans_documentId_unique` ON `training_plans` (`documentId`);--> statement-breakpoint
ALTER TABLE `workout_sessions` ADD `planId` text;--> statement-breakpoint
ALTER TABLE `workout_sessions` ADD `planDay` text;--> statement-breakpoint
ALTER TABLE `workout_sessions` ADD `planRevision` integer;--> statement-breakpoint
ALTER TABLE `workout_sessions` ADD `planWeekNo` integer;