/**
 * Installs or removes the CRM's launchd jobs (see src/scheduling/jobs.ts).
 *   npm run schedule:install [-- <job name>...]
 *   npm run schedule:uninstall [-- <job name>...]
 */
import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { SCHEDULED_JOBS } from "@/scheduling/jobs";
import { installJobs, labelFor, uninstallJobs, type LaunchdEnv } from "@/scheduling/launchd";

const [command, ...names] = process.argv.slice(2);
if (command !== "install" && command !== "uninstall") {
  console.error("Usage: tsx scripts/schedule.ts install|uninstall [job name...]");
  process.exit(1);
}
if (process.platform !== "darwin") {
  console.error("launchd scheduling is macOS-only.");
  process.exit(1);
}
const unknown = names.filter((n) => !SCHEDULED_JOBS.some((j) => j.name === n));
if (unknown.length) {
  console.error(`Unknown job(s): ${unknown.join(", ")}. Known: ${SCHEDULED_JOBS.map((j) => j.name).join(", ")}`);
  process.exit(1);
}
const jobs = names.length ? SCHEDULED_JOBS.filter((j) => names.includes(j.name)) : SCHEDULED_JOBS;

const repoDir = process.cwd();
const env: LaunchdEnv = {
  homeDir: homedir(),
  repoDir,
  nodePath: process.execPath,
  uid: process.getuid!(),
  launchctl: (args) =>
    new Promise((resolve) =>
      execFile("launchctl", args, (error, _stdout, stderr) =>
        resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stderr }),
      ),
    ),
};

if (command === "install") {
  mkdirSync(join(repoDir, "data", "logs"), { recursive: true });
  await installJobs(jobs, env);
  for (const job of jobs) {
    const times = job.times.map((t) => `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`);
    console.log(`Installed ${labelFor(job)} (${times.join(", ")}); log: data/logs/${job.name}.log`);
  }
} else {
  await uninstallJobs(jobs, env);
  for (const job of jobs) console.log(`Removed ${labelFor(job)}`);
}
