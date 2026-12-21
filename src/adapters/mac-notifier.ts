import { execFile } from "node:child_process";
import type { Notification, Notifier } from "@/core/ports";

export type CommandRunner = (cmd: string, args: string[]) => Promise<{ code: number }>;

const execRunner: CommandRunner = (cmd, args) =>
  new Promise((resolve) => execFile(cmd, args, (error) => resolve({ code: error ? 1 : 0 })));

/** Base URL of the local app; notification links are paths relative to it. */
export const appUrl = () => process.env.JOB_CRM_URL ?? "http://localhost:3000";

const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/**
 * macOS notifications. With `terminal-notifier` installed (brew install terminal-notifier),
 * clicking a notification opens its link; otherwise it falls back to osascript, which
 * can't attach a click action.
 */
export class MacNotifier implements Notifier {
  private run: CommandRunner;
  private baseUrl: string;

  constructor(opts: { appUrl?: string; run?: CommandRunner } = {}) {
    this.run = opts.run ?? execRunner;
    this.baseUrl = opts.appUrl ?? appUrl();
  }

  async notify(n: Notification): Promise<void> {
    const hasTerminalNotifier = (await this.run("which", ["terminal-notifier"])).code === 0;
    if (hasTerminalNotifier) {
      const args = ["-title", "job-crm", "-subtitle", n.title, "-message", n.body, "-group", "job-crm"];
      if (n.url) args.push("-open", new URL(n.url, this.baseUrl).toString());
      await this.run("terminal-notifier", args);
      return;
    }
    await this.run("osascript", ["-e", `display notification ${quote(n.body)} with title "job-crm" subtitle ${quote(n.title)}`]);
  }
}
