CREATE TABLE `day_tags` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`localDate` text NOT NULL,
	`tag` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `day_tags_documentId_unique` ON `day_tags` (`documentId`);--> statement-breakpoint
CREATE UNIQUE INDEX `day_tags_localDate_tag_live_unique` ON `day_tags` (`localDate`,`tag`) WHERE "day_tags"."deletedAt" IS NULL;