CREATE TABLE `day_offs` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`localDate` text NOT NULL,
	`note` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `day_offs_documentId_unique` ON `day_offs` (`documentId`);--> statement-breakpoint
CREATE UNIQUE INDEX `day_offs_localDate_live_unique` ON `day_offs` (`localDate`) WHERE "day_offs"."deletedAt" IS NULL;--> statement-breakpoint
CREATE TABLE `meal_entries` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`eatenAt` text NOT NULL,
	`localDate` text NOT NULL,
	`slot` text NOT NULL,
	`description` text NOT NULL,
	`items` text,
	`label` text,
	`calories` integer,
	`proteinG` real,
	`source` text NOT NULL,
	`recipe` text,
	`savedMeal` text,
	`servings` real DEFAULT 1 NOT NULL,
	`restaurantPortion` integer DEFAULT false NOT NULL,
	`estimateStatus` text DEFAULT 'pending' NOT NULL,
	`estimateError` text,
	`notes` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `meal_entries_documentId_unique` ON `meal_entries` (`documentId`);--> statement-breakpoint
CREATE INDEX `meal_entries_localDate_idx` ON `meal_entries` (`localDate`);--> statement-breakpoint
CREATE TABLE `outbox` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity` text NOT NULL,
	`clientId` text NOT NULL,
	`op` text NOT NULL,
	`payload` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`lastError` text,
	`nextAttemptAt` text,
	`sentAt` text,
	`createdAt` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `outbox_entity_clientId_idx` ON `outbox` (`entity`,`clientId`);--> statement-breakpoint
CREATE TABLE `recipes` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`ingredients` text NOT NULL,
	`steps` text NOT NULL,
	`prepMinutes` integer NOT NULL,
	`servings` real NOT NULL,
	`caloriesPerServing` integer NOT NULL,
	`proteinPerServing` real NOT NULL,
	`tags` text NOT NULL,
	`image` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recipes_documentId_unique` ON `recipes` (`documentId`);--> statement-breakpoint
CREATE TABLE `saved_meals` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`items` text NOT NULL,
	`calories` integer NOT NULL,
	`proteinG` real NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `saved_meals_documentId_unique` ON `saved_meals` (`documentId`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`entity` text PRIMARY KEY NOT NULL,
	`cursorUpdatedAt` text,
	`cursorDocumentId` text
);
--> statement-breakpoint
CREATE TABLE `weight_entries` (
	`clientId` text PRIMARY KEY NOT NULL,
	`documentId` text,
	`updatedAt` text NOT NULL,
	`deletedAt` text,
	`measuredAt` text NOT NULL,
	`localDate` text NOT NULL,
	`weightKg` real NOT NULL,
	`source` text NOT NULL,
	`externalId` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `weight_entries_documentId_unique` ON `weight_entries` (`documentId`);--> statement-breakpoint
CREATE INDEX `weight_entries_localDate_idx` ON `weight_entries` (`localDate`);--> statement-breakpoint
CREATE UNIQUE INDEX `weight_entries_externalId_live_unique` ON `weight_entries` (`externalId`) WHERE "weight_entries"."deletedAt" IS NULL;