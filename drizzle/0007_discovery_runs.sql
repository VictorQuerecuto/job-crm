CREATE TABLE `discovery_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`crawl_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer NOT NULL,
	`complete` integer NOT NULL,
	`pages_fetched` integer NOT NULL,
	`pages_failed` integer NOT NULL,
	`candidates` integer NOT NULL,
	`inserted` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `discovery_runs_user_crawl` ON `discovery_runs` (`user_id`,`crawl_id`);