CREATE TABLE `merchant_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`merchant_key` text NOT NULL,
	`category` text NOT NULL,
	`account_id` text,
	`hit_count` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "merchant_rules_hits_chk" CHECK("merchant_rules"."hit_count" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `merchant_rules_user_key_uq` ON `merchant_rules` (`user_id`,`merchant_key`);--> statement-breakpoint
ALTER TABLE `strategies` ADD `pulse_id` text REFERENCES pulse_strategies(id) ON DELETE SET NULL;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`amount` real NOT NULL,
	`direction` text NOT NULL,
	`merchant` text NOT NULL,
	`category` text NOT NULL,
	`account_id` text,
	`time` text,
	`source` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "tx_amount_chk" CHECK("__new_transactions"."amount" > 0),
	CONSTRAINT "tx_direction_chk" CHECK("__new_transactions"."direction" IN ('in', 'out')),
	CONSTRAINT "tx_date_chk" CHECK("__new_transactions"."date" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "tx_time_chk" CHECK("__new_transactions"."time" IS NULL OR "__new_transactions"."time" GLOB '[0-2][0-9]:[0-5][0-9]')
);
--> statement-breakpoint
INSERT INTO `__new_transactions`("id", "user_id", "date", "amount", "direction", "merchant", "category", "account_id", "time", "source", "note", "created_at") SELECT "id", "user_id", "date", "amount", "direction", "merchant", "category", NULL, NULL, "source", "note", "created_at" FROM `transactions`;--> statement-breakpoint
DROP TABLE `transactions`;--> statement-breakpoint
ALTER TABLE `__new_transactions` RENAME TO `transactions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `tx_user_date_idx` ON `transactions` (`user_id`,`date`);--> statement-breakpoint
CREATE INDEX `tx_account_idx` ON `transactions` (`account_id`);--> statement-breakpoint
-- Data migration: v1 category keys → taxonomy keys (mirrors LEGACY_CATEGORY_MAP in shared/categories.ts),
-- and link legacy loan payments to an account when it is unambiguous.
-- car_payment → the user's car_loan account, only when they have exactly one.
UPDATE `transactions` SET `account_id` = (
  SELECT a.`id` FROM `accounts` a WHERE a.`user_id` = `transactions`.`user_id` AND a.`type` = 'car_loan'
) WHERE `category` = 'car_payment' AND `account_id` IS NULL AND (
  SELECT COUNT(*) FROM `accounts` a WHERE a.`user_id` = `transactions`.`user_id` AND a.`type` = 'car_loan'
) = 1;--> statement-breakpoint
-- debt_payment → the user's single non-mortgage debt account, only when they have exactly one.
UPDATE `transactions` SET `account_id` = (
  SELECT a.`id` FROM `accounts` a WHERE a.`user_id` = `transactions`.`user_id`
    AND a.`type` IN ('credit_card', 'car_loan', 'student_loan', 'line_of_credit')
) WHERE `category` = 'debt_payment' AND `account_id` IS NULL AND (
  SELECT COUNT(*) FROM `accounts` a WHERE a.`user_id` = `transactions`.`user_id`
    AND a.`type` IN ('credit_card', 'car_loan', 'student_loan', 'line_of_credit')
) = 1;--> statement-breakpoint
UPDATE `transactions` SET `category` = 'salary' WHERE `category` = 'income';--> statement-breakpoint
UPDATE `transactions` SET `category` = 'transit' WHERE `category` = 'transport';--> statement-breakpoint
UPDATE `transactions` SET `category` = 'loan_payment' WHERE `category` IN ('car_payment', 'debt_payment');--> statement-breakpoint
UPDATE `strategies` SET `category` = CASE `category`
  WHEN 'income' THEN 'salary' WHEN 'transport' THEN 'transit' ELSE 'loan_payment' END
  WHERE `category` IN ('income', 'transport', 'car_payment', 'debt_payment');--> statement-breakpoint
UPDATE `quick_add_buttons` SET `category` = CASE `category`
  WHEN 'income' THEN 'salary' WHEN 'transport' THEN 'transit' ELSE 'loan_payment' END
  WHERE `category` IN ('income', 'transport', 'car_payment', 'debt_payment');--> statement-breakpoint
UPDATE `suggestions` SET `action` = json_set(`action`, '$.category', CASE json_extract(`action`, '$.category')
  WHEN 'income' THEN 'salary' WHEN 'transport' THEN 'transit' ELSE 'loan_payment' END)
  WHERE json_extract(`action`, '$.category') IN ('income', 'transport', 'car_payment', 'debt_payment');
