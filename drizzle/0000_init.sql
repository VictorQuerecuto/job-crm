CREATE TABLE `companies` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`ats` text NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`source` text NOT NULL,
	`blocked` integer DEFAULT false NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`last_polled_at` integer,
	`last_live_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `companies_user_ats_slug` ON `companies` (`user_id`,`ats`,`slug`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`company_id` integer NOT NULL,
	`ats_job_id` text NOT NULL,
	`title` text NOT NULL,
	`location` text NOT NULL,
	`remote` integer DEFAULT false NOT NULL,
	`url` text NOT NULL,
	`description` text NOT NULL,
	`posted_at` integer,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`state` text DEFAULT 'open' NOT NULL,
	`fit_score` integer,
	`triage` text DEFAULT 'new' NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_company_ats_job_id` ON `jobs` (`company_id`,`ats_job_id`);--> statement-breakpoint
CREATE INDEX `jobs_user_state` ON `jobs` (`user_id`,`state`);