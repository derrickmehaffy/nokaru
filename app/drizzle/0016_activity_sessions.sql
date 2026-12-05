CREATE TABLE `activity_sessions` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`localDate` text NOT NULL,
	`type` text NOT NULL,
	`startedAt` text NOT NULL,
	`endedAt` text NOT NULL,
	`movingSeconds` integer NOT NULL,
	`pauses` text NOT NULL,
	`distanceM` real,
	`feel` text,
	`notes` text,
	`source` text NOT NULL,
	`hcRecordId` text,
	`hcOrigin` text,
	`enrichment` text,
	`timeZone` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `activity_sessions_documentId_unique` ON `activity_sessions` (`documentId`);--> statement-breakpoint
CREATE INDEX `activity_sessions_localDate_idx` ON `activity_sessions` (`localDate`);--> statement-breakpoint
CREATE INDEX `activity_sessions_hcRecordId_idx` ON `activity_sessions` (`hcRecordId`);