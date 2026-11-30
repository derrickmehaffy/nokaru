ALTER TABLE `workout_sessions` ADD `gymClientId` text;--> statement-breakpoint
CREATE INDEX `workout_sessions_gymClientId_idx` ON `workout_sessions` (`gymClientId`);