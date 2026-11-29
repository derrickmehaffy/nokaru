CREATE TABLE `incline_feedback` (
	`sessionClientId` text PRIMARY KEY NOT NULL,
	`planWeek` integer NOT NULL,
	`action` text NOT NULL,
	`durationMin` integer NOT NULL,
	`peakInclinePct` integer NOT NULL,
	`lastChange` text,
	`rating` text,
	`painOverADay` integer,
	`recordedAt` text NOT NULL,
	`localDate` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `incline_feedback_recordedAt_idx` ON `incline_feedback` (`recordedAt`);