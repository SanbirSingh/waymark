CREATE INDEX `goals_user_idx` ON `goals` (`user_id`,`status`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_quick_add_buttons` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`label` text NOT NULL,
	`amount` real NOT NULL,
	`category` text NOT NULL,
	`merchant` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "quick_add_amount_chk" CHECK("__new_quick_add_buttons"."amount" > 0)
);
--> statement-breakpoint
INSERT INTO `__new_quick_add_buttons`("id", "user_id", "label", "amount", "category", "merchant", "sort") SELECT "id", "user_id", "label", "amount", "category", "merchant", "sort" FROM `quick_add_buttons`;--> statement-breakpoint
DROP TABLE `quick_add_buttons`;--> statement-breakpoint
ALTER TABLE `__new_quick_add_buttons` RENAME TO `quick_add_buttons`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `quick_add_user_idx` ON `quick_add_buttons` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `rules_registry_id_version_uq` ON `rules_registry` (`id`,`version`);--> statement-breakpoint
CREATE TABLE `__new_strategies` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`source` text NOT NULL,
	`template` text NOT NULL,
	`title` text NOT NULL,
	`category` text,
	`monthly_amount` real NOT NULL,
	`target_amount` real,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`close_reason` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "strategies_amount_chk" CHECK("__new_strategies"."monthly_amount" >= 0),
	CONSTRAINT "strategies_status_chk" CHECK("__new_strategies"."status" IN ('active', 'completed', 'paused', 'abandoned'))
);
--> statement-breakpoint
INSERT INTO `__new_strategies`("id", "user_id", "source", "template", "title", "category", "monthly_amount", "target_amount", "start_date", "end_date", "status", "close_reason", "created_at") SELECT "id", "user_id", "source", "template", "title", "category", "monthly_amount", "target_amount", "start_date", "end_date", "status", "close_reason", "created_at" FROM `strategies`;--> statement-breakpoint
DROP TABLE `strategies`;--> statement-breakpoint
ALTER TABLE `__new_strategies` RENAME TO `strategies`;--> statement-breakpoint
CREATE INDEX `strategies_user_idx` ON `strategies` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `__new_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`balance` real NOT NULL,
	`interest_rate` real,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "accounts_balance_chk" CHECK("__new_accounts"."balance" >= 0),
	CONSTRAINT "accounts_rate_chk" CHECK("__new_accounts"."interest_rate" IS NULL OR "__new_accounts"."interest_rate" BETWEEN 0 AND 100)
);
--> statement-breakpoint
INSERT INTO `__new_accounts`("id", "user_id", "type", "name", "balance", "interest_rate", "updated_at") SELECT "id", "user_id", "type", "name", "balance", "interest_rate", "updated_at" FROM `accounts`;--> statement-breakpoint
DROP TABLE `accounts`;--> statement-breakpoint
ALTER TABLE `__new_accounts` RENAME TO `accounts`;--> statement-breakpoint
CREATE INDEX `accounts_user_idx` ON `accounts` (`user_id`);--> statement-breakpoint
CREATE TABLE `__new_pulse_strategies` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`age_band` text NOT NULL,
	`income_band` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`template` text NOT NULL,
	`monthly_amount` real NOT NULL,
	`duration_months` integer NOT NULL,
	`result_text` text NOT NULL,
	`tried_count` integer NOT NULL,
	`completed_count` integer NOT NULL,
	`is_example` integer DEFAULT true NOT NULL,
	CONSTRAINT "pulse_counts_chk" CHECK("__new_pulse_strategies"."completed_count" BETWEEN 0 AND "__new_pulse_strategies"."tried_count")
);
--> statement-breakpoint
INSERT INTO `__new_pulse_strategies`("id", "username", "age_band", "income_band", "title", "description", "template", "monthly_amount", "duration_months", "result_text", "tried_count", "completed_count", "is_example") SELECT "id", "username", "age_band", "income_band", "title", "description", "template", "monthly_amount", "duration_months", "result_text", "tried_count", "completed_count", "is_example" FROM `pulse_strategies`;--> statement-breakpoint
DROP TABLE `pulse_strategies`;--> statement-breakpoint
ALTER TABLE `__new_pulse_strategies` RENAME TO `pulse_strategies`;--> statement-breakpoint
CREATE TABLE `__new_suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`rule_id` text NOT NULL,
	`rule_version` integer NOT NULL,
	`title` text NOT NULL,
	`reason` text NOT NULL,
	`risk_tag` text NOT NULL,
	`action` text NOT NULL,
	`facts` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`no_reason` text,
	`shown_at` text NOT NULL,
	`responded_at` text,
	`snooze_until` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "suggestions_status_chk" CHECK("__new_suggestions"."status" IN ('pending', 'yes', 'no', 'later'))
);
--> statement-breakpoint
INSERT INTO `__new_suggestions`("id", "user_id", "rule_id", "rule_version", "title", "reason", "risk_tag", "action", "facts", "status", "no_reason", "shown_at", "responded_at", "snooze_until") SELECT "id", "user_id", "rule_id", "rule_version", "title", "reason", "risk_tag", "action", "facts", "status", "no_reason", "shown_at", "responded_at", "snooze_until" FROM `suggestions`;--> statement-breakpoint
DROP TABLE `suggestions`;--> statement-breakpoint
ALTER TABLE `__new_suggestions` RENAME TO `suggestions`;--> statement-breakpoint
CREATE INDEX `suggestions_user_idx` ON `suggestions` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `__new_transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`amount` real NOT NULL,
	`direction` text NOT NULL,
	`merchant` text NOT NULL,
	`category` text NOT NULL,
	`source` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "tx_amount_chk" CHECK("__new_transactions"."amount" > 0),
	CONSTRAINT "tx_direction_chk" CHECK("__new_transactions"."direction" IN ('in', 'out')),
	CONSTRAINT "tx_date_chk" CHECK("__new_transactions"."date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);
--> statement-breakpoint
INSERT INTO `__new_transactions`("id", "user_id", "date", "amount", "direction", "merchant", "category", "source", "note", "created_at") SELECT "id", "user_id", "date", "amount", "direction", "merchant", "category", "source", "note", "created_at" FROM `transactions`;--> statement-breakpoint
DROP TABLE `transactions`;--> statement-breakpoint
ALTER TABLE `__new_transactions` RENAME TO `transactions`;--> statement-breakpoint
CREATE INDEX `tx_user_date_idx` ON `transactions` (`user_id`,`date`);--> statement-breakpoint
CREATE TABLE `__new_users` (
	`id` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`age` integer NOT NULL,
	`province` text NOT NULL,
	`housing` text NOT NULL,
	`dependents` integer DEFAULT 0 NOT NULL,
	`monthly_take_home` real NOT NULL,
	`pay_pattern` text NOT NULL,
	`monthly_essentials` real NOT NULL,
	`risk_comfort` text NOT NULL,
	`nudge_style` text NOT NULL,
	`peer_opt_in` integer DEFAULT false NOT NULL,
	`struggles` text DEFAULT '[]' NOT NULL,
	`goal_text` text DEFAULT '' NOT NULL,
	`is_demo` integer DEFAULT false NOT NULL,
	`persona_key` text,
	`tagline` text,
	`created_at` text NOT NULL,
	CONSTRAINT "users_age_chk" CHECK("__new_users"."age" BETWEEN 18 AND 120),
	CONSTRAINT "users_dependents_chk" CHECK("__new_users"."dependents" >= 0),
	CONSTRAINT "users_money_chk" CHECK("__new_users"."monthly_take_home" >= 0 AND "__new_users"."monthly_essentials" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_users`("id", "display_name", "age", "province", "housing", "dependents", "monthly_take_home", "pay_pattern", "monthly_essentials", "risk_comfort", "nudge_style", "peer_opt_in", "struggles", "goal_text", "is_demo", "persona_key", "tagline", "created_at") SELECT "id", "display_name", "age", "province", "housing", "dependents", "monthly_take_home", "pay_pattern", "monthly_essentials", "risk_comfort", "nudge_style", "peer_opt_in", "struggles", "goal_text", "is_demo", "persona_key", "tagline", "created_at" FROM `users`;--> statement-breakpoint
DROP TABLE `users`;--> statement-breakpoint
ALTER TABLE `__new_users` RENAME TO `users`;