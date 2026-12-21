import type { ScheduledJob } from "./launchd";

/**
 * Every launchd job the CRM installs. To schedule more work (e.g. the nightly
 * backup), add an entry here; `npm run schedule:install` picks it up.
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
];
