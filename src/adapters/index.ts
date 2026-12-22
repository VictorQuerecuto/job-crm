import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname } from "node:path";
import type {
  Clock,
  DatabaseSnapshot,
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
export { SqliteSnapshot } from "./sqlite-snapshot";

/**
 * fetch()-based HttpClient with a per-host rate limit: requests to the same
 * host start at least `minIntervalMs` apart, however many run concurrently.
 */
interface HostLimits {
  timeoutMs?: number;
  minIntervalMs?: number;
}

export class FetchHttpClient implements HttpClient {
  private nextSlot = new Map<string, number>();

  constructor(
    private opts: HostLimits & { hosts?: Record<string, HostLimits> } = {},
  ) {}

  private limits(host: string): Required<HostLimits> {
    const own = this.opts.hosts?.[host];
    return {
      timeoutMs: own?.timeoutMs ?? this.opts.timeoutMs ?? 20_000,
      minIntervalMs: own?.minIntervalMs ?? this.opts.minIntervalMs ?? 300,
    };
  }

  private async waitForSlot(host: string): Promise<void> {
    const interval = this.limits(host).minIntervalMs;
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot.get(host) ?? 0);
    this.nextSlot.set(host, slot + interval);
    if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
  }

  async get(url: string): Promise<HttpResponse> {
    const host = new URL(url).host;
    await this.waitForSlot(host);
    const res = await fetch(url, {
      headers: { "user-agent": "job-crm (local job search tool)", accept: "application/json, text/html;q=0.9, */*;q=0.8" },
      signal: AbortSignal.timeout(this.limits(host).timeoutMs),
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

/** The real adapters; `database` snapshots the connection the CRM was opened on. */
export function realPorts({ database }: { database: DatabaseSnapshot }): Ports {
  return {
    http: new FetchHttpClient({
      // The Common Crawl index server is shared and slow: long timeouts, about one request a second.
      hosts: { "index.commoncrawl.org": { timeoutMs: 180_000, minIntervalMs: 1_000 } },
    }),
    clock: systemClock,
    notifier: process.platform === "darwin" ? new MacNotifier() : new ConsoleNotifier(),
    tailoring: new ClaudeCodeProvider(),
    fs: new NodeFileSystem(),
    database,
  };
}
