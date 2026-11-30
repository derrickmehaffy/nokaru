CREATE TABLE `rekey_map` (
	`fromClientId` text PRIMARY KEY NOT NULL,
	`entity` text NOT NULL,
	`toClientId` text NOT NULL,
	`createdAt` text NOT NULL
);
