CREATE TABLE `sleep_nights` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`localDate` text NOT NULL,
	`minutesAsleep` integer NOT NULL,
	`minutesInBed` integer,
	`sleepStart` text,
	`staged` integer NOT NULL,
	`source` text NOT NULL,
	`timeZone` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sleep_nights_documentId_unique` ON `sleep_nights` (`documentId`);--> statement-breakpoint
CREATE UNIQUE INDEX `sleep_nights_localDate_live_unique` ON `sleep_nights` (`localDate`) WHERE "sleep_nights"."deletedAt" IS NULL;