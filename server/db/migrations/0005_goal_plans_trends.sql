CREATE TABLE `plan_checkins` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`month` text NOT NULL,
	`status` text NOT NULL,
	`why` text NOT NULL,
	`note` text,
	`suggest_adjust` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "plan_checkins_month_chk" CHECK("plan_checkins"."month" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "plan_checkins_status_chk" CHECK("plan_checkins"."status" IN ('ahead', 'on_track', 'behind', 'not_started'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plan_checkins_goal_month_uq` ON `plan_checkins` (`goal_id`,`month`);--> statement-breakpoint
CREATE TABLE `plan_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`goal` text,
	`constraints` text NOT NULL,
	`options` text DEFAULT '[]' NOT NULL,
	`messages` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "plan_drafts_status_chk" CHECK("plan_drafts"."status" IN ('open', 'accepted', 'abandoned'))
);
--> statement-breakpoint
CREATE INDEX `plan_drafts_user_idx` ON `plan_drafts` (`user_id`,`status`);--> statement-breakpoint
CREATE TABLE `plan_reviews` (
	`goal_id` text PRIMARY KEY NOT NULL,
	`review` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `trend_notes` (
	`user_id` text PRIMARY KEY NOT NULL,
	`week` text NOT NULL,
	`signal_key` text NOT NULL,
	`note` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `strategies` ADD `goal_id` text REFERENCES goals(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `strategies_goal_idx` ON `strategies` (`goal_id`);--> statement-breakpoint
ALTER TABLE `suggestions` ADD `evidence` text;