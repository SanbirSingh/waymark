CREATE TABLE `plan_bends` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`transaction_id` text,
	`surprise_key` text NOT NULL,
	`surprise` text NOT NULL,
	`option` text NOT NULL,
	`covered` real DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "plan_bends_covered_chk" CHECK("plan_bends"."covered" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plan_bends_goal_surprise_uq` ON `plan_bends` (`goal_id`,`surprise_key`);--> statement-breakpoint
CREATE INDEX `plan_bends_tx_idx` ON `plan_bends` (`transaction_id`);--> statement-breakpoint
ALTER TABLE `goals` ADD `buffer_monthly` real;