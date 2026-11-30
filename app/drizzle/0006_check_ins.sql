CREATE TABLE `check_ins` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`weekOf` text NOT NULL,
	`weekNo` integer NOT NULL,
	`stats` text,
	`safety` text,
	`suggestion` text,
	`suggestionResponse` text,
	`ifThenEvents` text,
	`adjustmentOffered` text,
	`adjustmentResponse` text,
	`stepsChange` text,
	`completedAt` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `check_ins_documentId_unique` ON `check_ins` (`documentId`);--> statement-breakpoint
CREATE UNIQUE INDEX `check_ins_weekOf_live_unique` ON `check_ins` (`weekOf`) WHERE "check_ins"."deletedAt" IS NULL;