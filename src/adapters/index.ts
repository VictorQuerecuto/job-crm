import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname } from "node:path";
import type {
  Clock,
  FileSystem,
  HttpClient,
  HttpResponse,
  Notification,
  Notifier,
  Ports,
} from "@/core/ports";
import { MacNotifier } from "./mac-notifier";
import { ClaudeCodeProvider } from "./claude-code";

export { ClaudeCodeProvider, DEFAULT_RESUMES_DIR } from "./claude-code";

/**
 * fetch()-based HttpClient with a per-host rate limit: requests to the same
 * host start at least `minIntervalMs` apart, however many run concurrently.
 */
export class FetchHttpClient implements HttpClient {
  private nextSlot = new Map<string, number>();

  constructor(
    private opts: { timeoutMs?: number; minIntervalMs?: number } = {},
  ) {}

  private async waitForSlot(host: string): Promise<void> {
    const interval = this.opts.minIntervalMs ?? 300;
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot.get(host) ?? 0);
    this.nextSlot.set(host, slot + interval);
    if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
  }

  async get(url: string): Promise<HttpResponse> {
    await this.waitForSlot(new URL(url).host);
    const res = await fetch(url, {
      headers: { "user-agent": "job-crm (local job search tool)", accept: "application/json" },
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000),
    });
    return { status: res.status, body: await res.text() };
  }
}

export const systemClock: Clock = { now: () => new Date() };

/** Logs notifications to stdout; used off macOS. */
export class ConsoleNotifier implements Notifier {
  async notify(n: Notification): Promise<void> {
    console.log(`[notify] ${n.title}: ${n.body}${n.url ? ` (${n.url})` : ""}`);
  }
}

const run = promisify(execFile);

export class NodeFileSystem implements FileSystem {
  readText(path: string) {
    return readFile(path, "utf8");
  }
  async writeText(path: string, contents: string) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }
  list(dir: string) {
    return readdir(dir);
  }
  async modifiedAt(path: string) {
    return (await stat(path)).mtime;
  }
  async copy(from: string, to: string) {
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
  }
  remove(path: string) {
    return rm(path);
  }
  /** macOS `open`: the default browser for URLs. */
  async openUrl(url: string) {
    await run("open", [url]);
  }
  /** macOS `open -R`: selects the file in a Finder window. */
  async reveal(path: string) {
    await run("open", ["-R", path]);
  }
}

export function realPorts(): Ports {
  return {
    http: new FetchHttpClient(),
    clock: systemClock,
    notifier: process.platform === "darwin" ? new MacNotifier() : new ConsoleNotifier(),
    tailoring: new ClaudeCodeProvider(),
    fs: new NodeFileSystem(),
  };
}
