CREATE TABLE `scout_conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scout_conversations_user_idx` ON `scout_conversations` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE TABLE `scout_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`role` text NOT NULL,
	`text` text NOT NULL,
	`blocks` text DEFAULT '[]' NOT NULL,
	`follow_ups` text DEFAULT '[]' NOT NULL,
	`source` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `scout_conversations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "scout_messages_role_chk" CHECK("scout_messages"."role" IN ('user', 'scout')),
	CONSTRAINT "scout_messages_source_chk" CHECK("scout_messages"."source" IS NULL OR "scout_messages"."source" IN ('ai', 'fallback', 'cache'))
);
--> statement-breakpoint
CREATE INDEX `scout_messages_conversation_idx` ON `scout_messages` (`conversation_id`,`created_at`);