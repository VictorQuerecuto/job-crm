import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  Clock,
  FileSystem,
  HttpClient,
  HttpResponse,
  Notification,
  Notifier,
  Ports,
  TailoringProvider,
  TailoringResult,
} from "@/core/ports";

export class FetchHttpClient implements HttpClient {
  constructor(private timeoutMs = 20_000) {}
  async get(url: string): Promise<HttpResponse> {
    const res = await fetch(url, {
      headers: { "user-agent": "job-crm (local job search tool)", accept: "application/json" },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    return { status: res.status, body: await res.text() };
  }
}

export const systemClock: Clock = { now: () => new Date() };

/** Placeholder until macOS notifications land (issue #13): logs to stdout. */
export class ConsoleNotifier implements Notifier {
  async notify(n: Notification): Promise<void> {
    console.log(`[notify] ${n.title}: ${n.body}${n.url ? ` (${n.url})` : ""}`);
  }
}

/** Placeholder until ClaudeCodeProvider lands (issue #11). */
export class UnavailableTailoringProvider implements TailoringProvider {
  async tailor(): Promise<TailoringResult> {
    return { ok: false, error: "Tailoring is not set up yet." };
  }
}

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
}

export function realPorts(): Ports {
  return {
    http: new FetchHttpClient(),
    clock: systemClock,
    notifier: new ConsoleNotifier(),
    tailoring: new UnavailableTailoringProvider(),
    fs: new NodeFileSystem(),
  };
}
