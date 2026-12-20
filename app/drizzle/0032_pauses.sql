CREATE TABLE `pauses` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`fromDate` text NOT NULL,
	`toDate` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pauses_documentId_unique` ON `pauses` (`documentId`);