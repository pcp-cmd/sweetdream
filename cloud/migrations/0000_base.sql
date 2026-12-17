CREATE TABLE `notes` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`owner` text NOT NULL,
	`study` text NOT NULL,
	`body` text NOT NULL,
	`created` integer NOT NULL,
	`refs` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notes_id_unique` ON `notes` (`id`);--> statement-breakpoint
CREATE INDEX `timeline` ON `notes` (`owner`,`study`,`seq`);--> statement-breakpoint
CREATE TABLE `studies` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`question` text,
	`checkpoint` text,
	`updated` integer NOT NULL,
	`run` text,
	`paused` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE INDEX `recent` ON `studies` (`owner`,`updated`);