/**
 * macOS launchd LaunchAgents for the CRM's scheduled work (sync, backup, ...).
 * Each ScheduledJob becomes ~/Library/LaunchAgents/com.job-crm.<name>.plist,
 * running `node tsx <script> <args>` from the repo at the given local times.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface ScheduledJob {
  /** Short id; the launchd label is `com.job-crm.<name>` and the log is data/logs/<name>.log. */
  name: string;
  description: string;
  /** Script to run, relative to the repo root. */
  script: string;
  args?: string[];
  /** Local times to run at; with `day`, only on that day of the month. */
  times: Array<{ day?: number; hour: number; minute: number }>;
}

export interface LaunchctlResult {
  code: number;
  stderr: string;
}

export interface LaunchdEnv {
  homeDir: string;
  repoDir: string;
  /** Absolute path to node; launchd jobs don't inherit the shell's PATH. */
  nodePath: string;
  uid: number;
  launchctl: (args: string[]) => Promise<LaunchctlResult>;
}

export const labelFor = (job: ScheduledJob) => `com.job-crm.${job.name}`;

const agentsDir = (env: LaunchdEnv) => join(env.homeDir, "Library", "LaunchAgents");
const plistPath = (job: ScheduledJob, env: LaunchdEnv) => join(agentsDir(env), `${labelFor(job)}.plist`);
const logPath = (job: ScheduledJob, env: LaunchdEnv) => join(env.repoDir, "data", "logs", `${job.name}.log`);

const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const str = (s: string) => `<string>${escapeXml(s)}</string>`;

export function plistFor(job: ScheduledJob, env: LaunchdEnv): string {
  const program = [env.nodePath, join(env.repoDir, "node_modules", "tsx", "dist", "cli.mjs"), job.script, ...(job.args ?? [])];
  const times = job.times.map(
    (t) => `    <dict>${
      t.day === undefined
        ? ""
        : `
      <key>Day</key>
      <integer>${t.day}</integer>`
    }
      <key>Hour</key>
      <integer>${t.hour}</integer>
      <key>Minute</key>
      <integer>${t.minute}</integer>
    </dict>`,
  );
  const path = [join(env.nodePath, ".."), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].join(":");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- ${escapeXml(job.description)}. Managed by job-crm: npm run schedule:install / schedule:uninstall. -->
<plist version="1.0">
<dict>
  <key>Label</key>
  ${str(labelFor(job))}
  <key>ProgramArguments</key>
  <array>
${program.map((a) => `    ${str(a)}`).join("\n")}
  </array>
  <key>WorkingDirectory</key>
  ${str(env.repoDir)}
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    ${str(path)}
  </dict>
  <key>StartCalendarInterval</key>
  <array>
${times.join("\n")}
  </array>
  <key>StandardOutPath</key>
  ${str(logPath(job, env))}
  <key>StandardErrorPath</key>
  ${str(logPath(job, env))}
</dict>
</plist>
`;
}

/** Writes and (re)loads a LaunchAgent for each job. Safe to re-run after changing a job. */
export async function installJobs(jobs: ScheduledJob[], env: LaunchdEnv): Promise<void> {
  await mkdir(agentsDir(env), { recursive: true });
  for (const job of jobs) {
    const path = plistPath(job, env);
    await writeFile(path, plistFor(job, env));
    // Unload any earlier copy first; failure just means it wasn't loaded.
    await env.launchctl(["bootout", `gui/${env.uid}/${labelFor(job)}`]);
    const loaded = await env.launchctl(["bootstrap", `gui/${env.uid}`, path]);
    if (loaded.code !== 0) {
      throw new Error(`launchctl couldn't load ${labelFor(job)} (exit ${loaded.code}): ${loaded.stderr.trim()}`);
    }
  }
}

/** Unloads each job and deletes its plist. Jobs that aren't installed are skipped. */
export async function uninstallJobs(jobs: ScheduledJob[], env: LaunchdEnv): Promise<void> {
  for (const job of jobs) {
    await env.launchctl(["bootout", `gui/${env.uid}/${labelFor(job)}`]);
    await rm(plistPath(job, env), { force: true });
  }
}
