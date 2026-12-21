import { readFileSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  Clock,
  FileSystem,
  HttpClient,
  HttpResponse,
  Notification,
  Notifier,
  TailoringProvider,
  TailoringRequest,
  TailoringResult,
} from "@/core/ports";

const FIXTURES = join(import.meta.dirname, "..", "fixtures");

/** Replays saved responses. Any URL without a registered response is a test bug and returns 599. */
export class ReplayHttpClient implements HttpClient {
  private responses = new Map<string, HttpResponse>();
  private once = new Map<string, HttpResponse[]>();
  readonly requested: string[] = [];

  /** Register a saved fixture (path relative to src/test/fixtures) for a URL. */
  replay(url: string, fixture: string, status = 200): this {
    this.responses.set(url, { status, body: readFileSync(join(FIXTURES, fixture), "utf8") });
    return this;
  }

  respond(url: string, response: HttpResponse): this {
    this.responses.set(url, response);
    return this;
  }

  /** Queue a response served once, before the URL's standing response (e.g. a 504 then a retry). */
  respondOnce(url: string, response: HttpResponse): this {
    this.once.set(url, [...(this.once.get(url) ?? []), response]);
    return this;
  }

  async get(url: string): Promise<HttpResponse> {
    this.requested.push(url);
    const queued = this.once.get(url)?.shift();
    if (queued) return queued;
    return this.responses.get(url) ?? { status: 599, body: `no replay registered for ${url}` };
  }
}

export class FixedClock implements Clock {
  constructor(private current: Date = new Date("2026-12-21T12:00:00Z")) {}
  now(): Date {
    return new Date(this.current);
  }
  set(iso: string): void {
    this.current = new Date(iso);
  }
}

export class RecordingNotifier implements Notifier {
  readonly sent: Notification[] = [];
  async notify(notification: Notification): Promise<void> {
    this.sent.push(notification);
  }
}

export class FakeTailoringProvider implements TailoringProvider {
  readonly requests: TailoringRequest[] = [];
  result: TailoringResult = { ok: true, pdfPath: "/resumes/fake.pdf", gaps: [] };
  async tailor(request: TailoringRequest): Promise<TailoringResult> {
    this.requests.push(request);
    return this.result;
  }
}

/** Real filesystem operations confined to a temp directory root. */
export class TempFileSystem implements FileSystem {
  constructor(readonly root: string) {}
  private resolve(path: string): string {
    return join(this.root, path);
  }
  async readText(path: string): Promise<string> {
    return readFile(this.resolve(path), "utf8");
  }
  async writeText(path: string, contents: string): Promise<void> {
    await mkdir(dirname(this.resolve(path)), { recursive: true });
    await writeFile(this.resolve(path), contents);
  }
  async list(dir: string): Promise<string[]> {
    return readdir(this.resolve(dir));
  }
}
