-- 0007 added plan_drafts.goal_id without ON DELETE SET NULL (drizzle-kit drops the action on ADD COLUMN).
-- Rebuild the table so deleting a goal nulls the link instead of failing. Foreign keys are OFF during migrations.
CREATE TABLE `__new_plan_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`goal` text,
	`constraints` text NOT NULL,
	`options` text DEFAULT '[]' NOT NULL,
	`messages` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`goal_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "plan_drafts_status_chk" CHECK("__new_plan_drafts"."status" IN ('open', 'accepted', 'abandoned'))
);
--> statement-breakpoint
INSERT INTO `__new_plan_drafts` (`id`, `user_id`, `goal`, `constraints`, `options`, `messages`, `status`, `goal_id`, `created_at`, `updated_at`)
SELECT `id`, `user_id`, `goal`, `constraints`, `options`, `messages`, `status`, `goal_id`, `created_at`, `updated_at` FROM `plan_drafts`;
--> statement-breakpoint
DROP TABLE `plan_drafts`;
--> statement-breakpoint
ALTER TABLE `__new_plan_drafts` RENAME TO `plan_drafts`;
--> statement-breakpoint
CREATE INDEX `plan_drafts_user_idx` ON `plan_drafts` (`user_id`,`status`);
