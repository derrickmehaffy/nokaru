ALTER TABLE `saved_meals` ADD `lastUsedAt` text;--> statement-breakpoint
ALTER TABLE `saved_meals` ADD `useCount` integer DEFAULT 0 NOT NULL;