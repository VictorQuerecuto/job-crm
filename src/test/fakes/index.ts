import { readFileSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  Clock,
  DatabaseSnapshot,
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
  /** When set, tailor() rejects with this instead of returning `result` (e.g. `claude` not installed). */
  throws?: Error;
  private held: Promise<void> | null = null;
  /** Makes later tailor() calls wait until the returned release function is called (a run still in progress). */
  hold(): () => void {
    let release!: () => void;
    this.held = new Promise<void>((r) => (release = r));
    return release;
  }
  async tailor(request: TailoringRequest): Promise<TailoringResult> {
    this.requests.push(request);
    if (this.held) await this.held;
    if (this.throws) throw this.throws;
    return this.result;
  }
}

/** Real filesystem operations confined to a temp directory root. */
export class TempFileSystem implements FileSystem {
  /** URLs passed to openUrl(); nothing is actually opened. */
  readonly opened: string[] = [];
  /** Paths passed to reveal(); Finder is never touched. */
  readonly revealed: string[] = [];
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
  async modifiedAt(path: string): Promise<Date> {
    return (await stat(this.resolve(path))).mtime;
  }
  async copy(from: string, to: string): Promise<void> {
    await mkdir(dirname(this.resolve(to)), { recursive: true });
    await copyFile(this.resolve(from), this.resolve(to));
  }
  async remove(path: string): Promise<void> {
    await rm(this.resolve(path));
  }
  async openUrl(url: string): Promise<void> {
    this.opened.push(url);
  }
  async reveal(path: string): Promise<void> {
    this.revealed.push(path);
  }
  /** Test helper: writes a file and backdates (or forward-dates) its modification time. */
  async writeFileAt(path: string, contents: string, modifiedAtIso: string): Promise<void> {
    await this.writeText(path, contents);
    const at = new Date(modifiedAtIso);
    await utimes(this.resolve(path), at, at);
  }
}

/** Real snapshots of the test database, with paths confined to the temp directory root (like TempFileSystem). */
export class TempDatabaseSnapshot implements DatabaseSnapshot {
  constructor(
    private inner: DatabaseSnapshot,
    readonly root: string,
  ) {}
  snapshot(to: string): Promise<void> {
    return this.inner.snapshot(join(this.root, to));
  }
}
