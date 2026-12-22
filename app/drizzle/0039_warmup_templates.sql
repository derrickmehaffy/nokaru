CREATE TABLE `warmup_templates` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`exerciseId` text NOT NULL,
	`sets` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `warmup_templates_documentId_unique` ON `warmup_templates` (`documentId`);--> statement-breakpoint
CREATE UNIQUE INDEX `warmup_templates_exerciseId_live_unique` ON `warmup_templates` (`exerciseId`) WHERE "warmup_templates"."deletedAt" IS NULL;