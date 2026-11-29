CREATE TABLE `workout_sessions` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`localDate` text NOT NULL,
	`startedAt` text NOT NULL,
	`endedAt` text,
	`sequenceNo` integer NOT NULL,
	`planWeek` integer NOT NULL,
	`sets` text NOT NULL,
	`cardio` text NOT NULL,
	`notes` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workout_sessions_documentId_unique` ON `workout_sessions` (`documentId`);--> statement-breakpoint
CREATE INDEX `workout_sessions_sequenceNo_idx` ON `workout_sessions` (`sequenceNo`);