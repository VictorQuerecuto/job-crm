/**
 * Ports: the CRM core's only ways of touching the outside world.
 * Real adapters live in src/adapters; tests use the fakes in src/test/fakes.
 */

export interface HttpResponse {
  status: number;
  body: string;
}

export interface HttpClient {
  get(url: string): Promise<HttpResponse>;
}

export interface Clock {
  now(): Date;
}

export interface Notification {
  title: string;
  body: string;
  /** Opened when the notification is clicked. */
  url?: string;
}

export interface Notifier {
  notify(notification: Notification): Promise<void>;
}

export interface TailoringRequest {
  company: string;
  title: string;
  url: string;
  description: string;
}

export type TailoringResult =
  | { ok: true; pdfPath: string; gaps: string[] }
  | { ok: false; error: string };

export interface TailoringProvider {
  tailor(request: TailoringRequest): Promise<TailoringResult>;
}

export interface FileSystem {
  readText(path: string): Promise<string>;
  writeText(path: string, contents: string): Promise<void>;
  list(dir: string): Promise<string[]>;
  /** The file's last modification time. */
  modifiedAt(path: string): Promise<Date>;
  /** Byte-for-byte copy, creating the destination's folder if needed. */
  copy(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Opens a URL in the default browser. */
  openUrl(url: string): Promise<void>;
  /** Shows a file selected in Finder. */
  reveal(path: string): Promise<void>;
}

/** The live database, from the outside: a consistent copy can be taken while the app is writing. */
export interface DatabaseSnapshot {
  /** Writes a consistent snapshot of the database to `to`, creating its folder if needed. */
  snapshot(to: string): Promise<void>;
}

export interface Ports {
  http: HttpClient;
  clock: Clock;
  notifier: Notifier;
  tailoring: TailoringProvider;
  fs: FileSystem;
  database: DatabaseSnapshot;
}
