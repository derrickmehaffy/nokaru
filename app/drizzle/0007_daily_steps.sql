CREATE TABLE `daily_steps` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`localDate` text NOT NULL,
	`steps` integer NOT NULL,
	`source` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `daily_steps_documentId_unique` ON `daily_steps` (`documentId`);--> statement-breakpoint
CREATE UNIQUE INDEX `daily_steps_localDate_live_unique` ON `daily_steps` (`localDate`) WHERE "daily_steps"."deletedAt" IS NULL;