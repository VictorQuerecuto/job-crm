import { spawn } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { TailoringProvider, TailoringRequest, TailoringResult } from "@/core/ports";
import { buildTailoringPrompt, RESULT_MARKER } from "@/core/tailoring";

/** Where the tailor-resume skill saves tailored PDFs (override with JOB_CRM_RESUMES_DIR, as the import script does). */
export const DEFAULT_RESUMES_DIR =
  process.env.JOB_CRM_RESUMES_DIR ?? join(homedir(), "Downloads", "Documents", "Job Search", "Resumes");
export const DEFAULT_SKILL_DIR = join(homedir(), ".claude", "skills", "tailor-resume");

export interface CommandResult {
  /** Exit code, or null if the process was killed. */
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export type CommandRunner = (
  command: string,
  args: string[],
  options: { input: string; cwd: string; timeoutMs: number },
) => Promise<CommandResult>;

export interface ClaudeCodeProviderOptions {
  run?: CommandRunner;
  resumesDir?: string;
  skillDir?: string;
  /** Working folder for the run; the skill leaves each resume's HTML source here. */
  workDir?: string;
  timeoutMs?: number;
  command?: string;
  /** Checks the reported PDF really was written. */
  exists?: (path: string) => Promise<boolean>;
}

/**
 * Tools the headless run is pre-approved for (see docs/tailoring.md). With
 * `--print`, anything not listed here that would prompt is denied instead.
 */
export function allowedTools(skillDir: string): string[] {
  const render = join(skillDir, "scripts", "render.sh");
  const renderTilde = render.replace(homedir(), "~");
  return [
    "Skill",
    "Read",
    "Write",
    "Edit",
    "Glob",
    "Grep",
    `Bash(${render} *)`,
    `Bash(bash ${render} *)`,
    `Bash(${renderTilde} *)`,
    `Bash(bash ${renderTilde} *)`,
    "Bash(cp *)",
    "Bash(ls *)",
    "Bash(mkdir *)",
    "Bash(pdftotext *)",
    "Bash(strings *)",
  ];
}

/**
 * v1 TailoringProvider: runs `claude -p` headless with the tailor-resume skill
 * on Victor's existing Claude plan. The prompt goes in on stdin; the reply's
 * last `TAILORING_RESULT {...}` line carries the PDF path and gaps.
 */
export class ClaudeCodeProvider implements TailoringProvider {
  private readonly run: CommandRunner;
  private readonly resumesDir: string;
  private readonly skillDir: string;
  private readonly workDir: string;
  private readonly timeoutMs: number;
  private readonly command: string;
  private readonly exists: (path: string) => Promise<boolean>;

  constructor(options: ClaudeCodeProviderOptions = {}) {
    this.run = options.run ?? spawnCommand;
    this.resumesDir = options.resumesDir ?? DEFAULT_RESUMES_DIR;
    this.skillDir = options.skillDir ?? DEFAULT_SKILL_DIR;
    this.workDir = options.workDir ?? join(process.cwd(), "data", "tailoring");
    this.timeoutMs = options.timeoutMs ?? 15 * 60_000;
    this.command = options.command ?? "claude";
    this.exists = options.exists ?? fileExists;
  }

  /** The argv for a run, minus the prompt (sent on stdin). */
  args(): string[] {
    return [
      "-p",
      "--output-format",
      "json",
      "--no-session-persistence",
      "--add-dir",
      this.resumesDir,
      "--add-dir",
      this.skillDir,
      "--allowedTools",
      ...allowedTools(this.skillDir),
    ];
  }

  async tailor(request: TailoringRequest): Promise<TailoringResult> {
    const prompt = buildTailoringPrompt(request, { resumesDir: this.resumesDir, headless: true });
    const result = await this.run(this.command, this.args(), {
      input: prompt,
      cwd: this.workDir,
      timeoutMs: this.timeoutMs,
    });
    const parsed = parseClaudeOutput(result, this.timeoutMs);
    if (parsed.ok && !(await this.exists(parsed.pdfPath))) {
      return { ok: false, error: `claude reported ${parsed.pdfPath}, but there's no file there` };
    }
    return parsed;
  }
}

function parseClaudeOutput(run: CommandResult, timeoutMs: number): TailoringResult {
  if (run.timedOut) return { ok: false, error: `claude timed out after ${Math.round(timeoutMs / 60_000)} min` };
  let reply: { is_error?: boolean; result?: string };
  try {
    reply = JSON.parse(run.stdout);
  } catch {
    const detail = (run.stderr || run.stdout).trim().slice(0, 500);
    return { ok: false, error: `claude exited with code ${run.code}${detail ? `: ${detail}` : ""}` };
  }
  const text = reply.result ?? "";
  if (reply.is_error || run.code !== 0) return { ok: false, error: `claude failed: ${text.trim().slice(0, 500)}` };
  const line = text
    .split("\n")
    .reverse()
    .find((l) => l.trim().startsWith(RESULT_MARKER));
  if (!line) return { ok: false, error: `claude finished but its reply had no ${RESULT_MARKER} line` };
  let parsed: { pdfPath?: unknown; gaps?: unknown; error?: unknown };
  try {
    parsed = JSON.parse(line.trim().slice(RESULT_MARKER.length));
  } catch {
    return { ok: false, error: `Couldn't read claude's ${RESULT_MARKER} line: ${line.trim()}` };
  }
  if (typeof parsed.error === "string") return { ok: false, error: parsed.error };
  if (typeof parsed.pdfPath !== "string" || !parsed.pdfPath) {
    return { ok: false, error: `claude's ${RESULT_MARKER} line had no pdfPath` };
  }
  const gaps = Array.isArray(parsed.gaps) ? parsed.gaps.filter((g): g is string => typeof g === "string") : [];
  return { ok: true, pdfPath: parsed.pdfPath, gaps };
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Runs a command with stdin input, collecting output; kills it after `timeoutMs`. */
export const spawnCommand: CommandRunner = async (command, args, { input, cwd, timeoutMs }) => {
  await mkdir(cwd, { recursive: true });
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: stderr || error.message, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
};
