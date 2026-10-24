CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`balance` real NOT NULL,
	`interest_rate` real,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `accounts_user_idx` ON `accounts` (`user_id`);--> statement-breakpoint
CREATE TABLE `ai_cache` (
	`hash` text PRIMARY KEY NOT NULL,
	`task` text NOT NULL,
	`response` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `balance_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`balance` real NOT NULL,
	`taken_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `snapshots_account_idx` ON `balance_snapshots` (`account_id`);--> statement-breakpoint
CREATE TABLE `dashboard_layouts` (
	`user_id` text PRIMARY KEY NOT NULL,
	`widgets` text NOT NULL,
	`generated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `events_type_idx` ON `events` (`type`);--> statement-breakpoint
CREATE TABLE `goals` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`target_amount` real,
	`target_date` text,
	`source_text` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `pulse_strategies` (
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
	`is_example` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE `quick_add_buttons` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`label` text NOT NULL,
	`amount` real NOT NULL,
	`category` text NOT NULL,
	`merchant` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `rules_registry` (
	`id` text NOT NULL,
	`version` integer NOT NULL,
	`title` text NOT NULL,
	`used_for` text NOT NULL,
	`internal_source` text NOT NULL,
	`phase` text NOT NULL,
	`reviewed_at` text NOT NULL,
	`next_review` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `strategies` (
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
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `suggestions` (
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
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `suggestions_user_idx` ON `suggestions` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `transactions` (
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
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `tx_user_date_idx` ON `transactions` (`user_id`,`date`);--> statement-breakpoint
CREATE TABLE `users` (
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
	`created_at` text NOT NULL
);
