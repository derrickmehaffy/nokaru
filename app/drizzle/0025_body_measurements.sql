CREATE TABLE `body_measurements` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`localDate` text NOT NULL,
	`measuredAt` text NOT NULL,
	`waistCm` real,
	`hipsCm` real,
	`chestCm` real,
	`armCm` real,
	`thighCm` real,
	`armSide` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `body_measurements_documentId_unique` ON `body_measurements` (`documentId`);--> statement-breakpoint
CREATE UNIQUE INDEX `body_measurements_localDate_live_unique` ON `body_measurements` (`localDate`) WHERE "body_measurements"."deletedAt" IS NULL;