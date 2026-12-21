/**
 * Installs (or with --uninstall removes) the monthly launchd job that runs
 * `npm run discover` at 09:00 on the 2nd of each month (new Common Crawl
 * indexes are published roughly monthly). Logs go to data/logs/discover.log.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const LABEL = "com.job-crm.discover";
const plistPath = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const root = process.cwd();
const uid = process.getuid?.() ?? 501;

const bootout = () => {
  try {
    execFileSync("launchctl", ["bootout", `gui/${uid}`, plistPath], { stdio: "ignore" });
  } catch {
    // not loaded
  }
};

if (process.argv.includes("--uninstall")) {
  bootout();
  if (existsSync(plistPath)) rmSync(plistPath);
  console.log(`Removed ${LABEL}.`);
} else {
  const logs = join(root, "data", "logs");
  mkdirSync(logs, { recursive: true });
  const npm = execFileSync("which", ["npm"], { encoding: "utf8" }).trim();
  writeFileSync(
    plistPath,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${npm}</string><string>run</string><string>discover</string></array>
  <key>WorkingDirectory</key><string>${root}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${process.env.PATH}</string></dict>
  <key>StartCalendarInterval</key>
  <dict><key>Day</key><integer>2</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>${join(logs, "discover.log")}</string>
  <key>StandardErrorPath</key><string>${join(logs, "discover.log")}</string>
</dict>
</plist>
`,
  );
  bootout();
  execFileSync("launchctl", ["bootstrap", `gui/${uid}`, plistPath]);
  console.log(`Installed ${LABEL} (monthly, 2nd at 09:00) → ${plistPath}`);
}
