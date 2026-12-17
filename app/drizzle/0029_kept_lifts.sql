CREATE TABLE `kept_lifts` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`exerciseId` text NOT NULL,
	`addedAt` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `kept_lifts_documentId_unique` ON `kept_lifts` (`documentId`);--> statement-breakpoint
CREATE UNIQUE INDEX `kept_lifts_exerciseId_live_unique` ON `kept_lifts` (`exerciseId`) WHERE "kept_lifts"."deletedAt" IS NULL;