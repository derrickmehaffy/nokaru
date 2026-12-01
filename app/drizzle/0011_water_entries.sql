CREATE TABLE `water_entries` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`loggedAt` text NOT NULL,
	`localDate` text NOT NULL,
	`amountMl` real NOT NULL,
	`source` text NOT NULL,
	`timeZone` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `water_entries_documentId_unique` ON `water_entries` (`documentId`);--> statement-breakpoint
CREATE INDEX `water_entries_localDate_idx` ON `water_entries` (`localDate`);