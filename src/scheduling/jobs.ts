import type { ScheduledJob } from "./launchd";

/**
 * Every launchd job the CRM installs. To schedule more work, add an entry here; `npm run schedule:install` picks it up.
 */
export const SCHEDULED_JOBS: ScheduledJob[] = [
  {
    name: "sync",
    description: "Sync job boards and notify about new high-fit Jobs",
    script: "scripts/sync.ts",
    args: ["--notify"],
    times: [
      { hour: 7, minute: 0 },
      { hour: 13, minute: 0 },
    ],
  },
  {
    name: "backup",
    description: "Copy the database to crm-backups, keeping the 14 most recent",
    script: "scripts/backup.ts",
    times: [{ hour: 2, minute: 30 }],
  },
  {
    name: "discover",
    description: "Scan the newest Common Crawl index for new Greenhouse, Lever and Ashby boards",
    script: "scripts/discover.ts",
    // Common Crawl publishes a new index roughly monthly; a run on an already-processed index does nothing.
    times: [{ day: 2, hour: 9, minute: 0 }],
  },
];
