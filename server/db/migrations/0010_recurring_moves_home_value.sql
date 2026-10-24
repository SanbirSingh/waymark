CREATE TABLE `account_moves` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`from_account_id` text NOT NULL,
	`to_account_id` text NOT NULL,
	`amount` real NOT NULL,
	`date` text NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`repeat` text,
	`recurring_item_id` text,
	`source` text NOT NULL,
	`suggestion_id` text,
	`strategy_id` text,
	`transaction_id` text,
	`how_to` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	`done_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recurring_item_id`) REFERENCES `recurring_items`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`suggestion_id`) REFERENCES `suggestions`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`strategy_id`) REFERENCES `strategies`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "account_moves_accounts_chk" CHECK("account_moves"."from_account_id" <> "account_moves"."to_account_id"),
	CONSTRAINT "account_moves_amount_chk" CHECK("account_moves"."amount" > 0),
	CONSTRAINT "account_moves_status_chk" CHECK("account_moves"."status" IN ('planned', 'done', 'cancelled')),
	CONSTRAINT "account_moves_repeat_chk" CHECK("account_moves"."repeat" IS NULL OR "account_moves"."repeat" IN ('weekly', 'biweekly', 'semimonthly', 'monthly', 'yearly')),
	CONSTRAINT "account_moves_source_chk" CHECK("account_moves"."source" IN ('suggestion', 'plan', 'scout', 'manual')),
	CONSTRAINT "account_moves_date_chk" CHECK("account_moves"."date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);
--> statement-breakpoint
CREATE INDEX `account_moves_user_idx` ON `account_moves` (`user_id`,`status`,`date`);--> statement-breakpoint
CREATE INDEX `account_moves_from_idx` ON `account_moves` (`from_account_id`);--> statement-breakpoint
CREATE INDEX `account_moves_to_idx` ON `account_moves` (`to_account_id`);--> statement-breakpoint
CREATE TABLE `recurring_dismissed` (
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `recurring_items` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`direction` text NOT NULL,
	`label` text NOT NULL,
	`merchant` text,
	`category` text NOT NULL,
	`account_id` text,
	`amount` real NOT NULL,
	`amount_type` text NOT NULL,
	`frequency` text NOT NULL,
	`anchor_date` text NOT NULL,
	`end_date` text,
	`auto_log` integer DEFAULT false NOT NULL,
	`source` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`candidate_key` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "recurring_items_direction_chk" CHECK("recurring_items"."direction" IN ('in', 'out')),
	CONSTRAINT "recurring_items_amount_type_chk" CHECK("recurring_items"."amount_type" IN ('fixed', 'estimate')),
	CONSTRAINT "recurring_items_frequency_chk" CHECK("recurring_items"."frequency" IN ('weekly', 'biweekly', 'semimonthly', 'monthly', 'yearly')),
	CONSTRAINT "recurring_items_source_chk" CHECK("recurring_items"."source" IN ('manual', 'detected')),
	CONSTRAINT "recurring_items_status_chk" CHECK("recurring_items"."status" IN ('active', 'paused')),
	CONSTRAINT "recurring_items_amount_chk" CHECK("recurring_items"."amount" > 0),
	CONSTRAINT "recurring_items_anchor_chk" CHECK("recurring_items"."anchor_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "recurring_items_end_chk" CHECK("recurring_items"."end_date" IS NULL OR ("recurring_items"."end_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND "recurring_items"."end_date" >= "recurring_items"."anchor_date"))
);
--> statement-breakpoint
CREATE INDEX `recurring_items_user_idx` ON `recurring_items` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `recurring_logs` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`due_date` text NOT NULL,
	`state` text NOT NULL,
	`transaction_id` text,
	`created_at` text NOT NULL,
	PRIMARY KEY(`item_id`, `due_date`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `recurring_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "recurring_logs_state_chk" CHECK("recurring_logs"."state" IN ('logged', 'skipped')),
	CONSTRAINT "recurring_logs_due_chk" CHECK("recurring_logs"."due_date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);
--> statement-breakpoint
CREATE INDEX `recurring_logs_user_idx` ON `recurring_logs` (`user_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `home_value` real;