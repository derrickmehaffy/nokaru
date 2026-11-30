CREATE TABLE `gyms` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`name` text NOT NULL,
	`location` text,
	`hours` text,
	`holidayNotes` text,
	`planName` text,
	`monthlyCost` real,
	`currency` text,
	`renewalDate` text,
	`checkIn` text,
	`equipment` text NOT NULL,
	`preset` text,
	`isDefault` integer DEFAULT false NOT NULL,
	`notes` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gyms_documentId_unique` ON `gyms` (`documentId`);--> statement-breakpoint
ALTER TABLE `sync_state` ADD `pulledAt` text;--> statement-breakpoint
ALTER TABLE `workout_sessions` ADD `gymId` text;--> statement-breakpoint
CREATE INDEX `workout_sessions_gymId_idx` ON `workout_sessions` (`gymId`);