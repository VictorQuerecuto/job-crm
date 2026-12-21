import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installJobs, uninstallJobs, type LaunchdEnv, type ScheduledJob } from "./launchd";
import { SCHEDULED_JOBS } from "./jobs";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function setup() {
  const home = mkdtempSync(join(tmpdir(), "job-crm-launchd-"));
  dirs.push(home);
  const calls: string[][] = [];
  const env: LaunchdEnv = {
    homeDir: home,
    repoDir: "/Users/me/code/job-crm",
    nodePath: "/opt/homebrew/bin/node",
    uid: 501,
    launchctl: async (args) => {
      calls.push(args);
      return { code: 0, stderr: "" };
    },
  };
  return { home, env, calls, agentsDir: join(home, "Library", "LaunchAgents") };
}

/** Whitespace-insensitive view of a plist for substring assertions. */
const squash = (xml: string) => xml.replace(/>\s+</g, "><");

const SYNC: ScheduledJob = {
  name: "sync",
  description: "Sync job boards",
  script: "scripts/sync.ts",
  args: ["--notify"],
  times: [
    { hour: 7, minute: 0 },
    { hour: 13, minute: 0 },
  ],
};

describe("installing scheduled jobs", () => {
  it("writes a LaunchAgent plist per job that runs the script at each time", async () => {
    const { env, agentsDir } = setup();

    await installJobs([SYNC], env);

    expect(readdirSync(agentsDir)).toEqual(["com.job-crm.sync.plist"]);
    const plist = squash(readFileSync(join(agentsDir, "com.job-crm.sync.plist"), "utf8"));
    expect(plist).toContain("<key>Label</key><string>com.job-crm.sync</string>");
    expect(plist).toContain(
      "<key>ProgramArguments</key><array>" +
        "<string>/opt/homebrew/bin/node</string>" +
        "<string>/Users/me/code/job-crm/node_modules/tsx/dist/cli.mjs</string>" +
        "<string>scripts/sync.ts</string>" +
        "<string>--notify</string></array>",
    );
    expect(plist).toContain("<key>WorkingDirectory</key><string>/Users/me/code/job-crm</string>");
    expect(plist).toContain(
      "<key>StartCalendarInterval</key><array>" +
        "<dict><key>Hour</key><integer>7</integer><key>Minute</key><integer>0</integer></dict>" +
        "<dict><key>Hour</key><integer>13</integer><key>Minute</key><integer>0</integer></dict></array>",
    );
    expect(plist).toContain("<key>StandardOutPath</key><string>/Users/me/code/job-crm/data/logs/sync.log</string>");
  });

  it("runs a monthly job on its day of the month", async () => {
    const { env, agentsDir } = setup();

    await installJobs([{ name: "monthly", description: "Monthly", script: "scripts/x.ts", times: [{ day: 2, hour: 9, minute: 0 }] }], env);

    const plist = squash(readFileSync(join(agentsDir, "com.job-crm.monthly.plist"), "utf8"));
    expect(plist).toContain(
      "<key>StartCalendarInterval</key><array>" +
        "<dict><key>Day</key><integer>2</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict></array>",
    );
  });

  it("loads each job into the user's launchd domain, replacing any earlier copy", async () => {
    const { env, calls, agentsDir } = setup();

    await installJobs([SYNC], env);

    const plistPath = join(agentsDir, "com.job-crm.sync.plist");
    expect(calls).toEqual([
      ["bootout", "gui/501/com.job-crm.sync"],
      ["bootstrap", "gui/501", plistPath],
    ]);
  });

  it("fails loudly when launchctl can't load a job", async () => {
    const { env } = setup();
    env.launchctl = async (args) => (args[0] === "bootstrap" ? { code: 5, stderr: "Input/output error" } : { code: 3, stderr: "" });

    await expect(installJobs([SYNC], env)).rejects.toThrow(/com\.job-crm\.sync.*Input\/output error/);
  });

  it("escapes XML in arguments", async () => {
    const { env, agentsDir } = setup();

    await installJobs([{ ...SYNC, args: ["--q=a&b<c"] }], env);

    expect(readFileSync(join(agentsDir, "com.job-crm.sync.plist"), "utf8")).toContain("<string>--q=a&amp;b&lt;c</string>");
  });
});

describe("uninstalling scheduled jobs", () => {
  it("unloads each job and deletes its plist", async () => {
    const { env, calls, agentsDir } = setup();
    await installJobs([SYNC], env);
    calls.length = 0;

    await uninstallJobs([SYNC], env);

    expect(calls).toEqual([["bootout", "gui/501/com.job-crm.sync"]]);
    expect(existsSync(join(agentsDir, "com.job-crm.sync.plist"))).toBe(false);
  });

  it("is a no-op for jobs that were never installed", async () => {
    const { env } = setup();
    env.launchctl = async () => ({ code: 3, stderr: "No such process" });

    await expect(uninstallJobs([SYNC], env)).resolves.toBeUndefined();
  });
});

describe("the job registry", () => {
  it("schedules the notifying sync at 07:00 and 13:00", () => {
    const sync = SCHEDULED_JOBS.find((j) => j.name === "sync");
    expect(sync).toMatchObject({ script: "scripts/sync.ts", args: ["--notify"] });
    expect(sync!.times).toEqual([
      { hour: 7, minute: 0 },
      { hour: 13, minute: 0 },
    ]);
  });

  it("schedules the database backup nightly at 02:30", () => {
    const backup = SCHEDULED_JOBS.find((j) => j.name === "backup");
    expect(backup).toMatchObject({ script: "scripts/backup.ts" });
    expect(backup!.times).toEqual([{ hour: 2, minute: 30 }]);
  });
});

describe("the discovery job", () => {
  it("scans Common Crawl monthly", () => {
    const discover = SCHEDULED_JOBS.find((j) => j.name === "discover");
    expect(discover).toMatchObject({ script: "scripts/discover.ts", times: [{ day: 2, hour: 9, minute: 0 }] });
  });
});
