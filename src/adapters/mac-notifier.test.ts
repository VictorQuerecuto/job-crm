import { describe, expect, it } from "vitest";
import { MacNotifier, type CommandRunner } from "./mac-notifier";

function recordingRunner(available: string[]) {
  const calls: Array<[string, string[]]> = [];
  const run: CommandRunner = async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === "which") return { code: available.includes(args[0]) ? 0 : 1 };
    return { code: 0 };
  };
  return { run, calls: () => calls.filter(([cmd]) => cmd !== "which") };
}

describe("MacNotifier", () => {
  it("uses terminal-notifier so clicking opens the Feed link in the app", async () => {
    const runner = recordingRunner(["terminal-notifier"]);
    const notifier = new MacNotifier({ appUrl: "http://localhost:3000", run: runner.run });

    await notifier.notify({ title: "2 new matches", body: "Jobs at or above fit 70.", url: "/?fit=70&since=x" });

    expect(runner.calls()).toEqual([
      [
        "terminal-notifier",
        ["-title", "job-crm", "-subtitle", "2 new matches", "-message", "Jobs at or above fit 70.", "-group", "job-crm", "-open", "http://localhost:3000/?fit=70&since=x"],
      ],
    ]);
  });

  it("falls back to osascript (no click action) when terminal-notifier isn't installed", async () => {
    const runner = recordingRunner([]);
    const notifier = new MacNotifier({ appUrl: "http://localhost:3000", run: runner.run });

    await notifier.notify({ title: 'Say "hi"', body: "Body", url: "/" });

    expect(runner.calls()).toEqual([
      ["osascript", ["-e", 'display notification "Body" with title "job-crm" subtitle "Say \\"hi\\""']],
    ]);
  });
});

/** Opt-in: shows a real macOS notification. Run with `NOTIFY_SMOKE=1 npx vitest run mac-notifier`. */
describe.skipIf(!process.env.NOTIFY_SMOKE)("MacNotifier smoke", () => {
  it("shows a notification", async () => {
    await new MacNotifier().notify({ title: "Smoke test", body: "If you see this, notifications work.", url: "/" });
  });
});
