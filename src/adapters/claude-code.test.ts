import { describe, expect, it } from "vitest";
import { ClaudeCodeProvider, type CommandResult, type CommandRunner } from "./claude-code";

const REQUEST = {
  company: "Figma",
  title: "Software Engineer - Full Stack",
  url: "https://boards.greenhouse.io/figma/jobs/123",
  description: "<p>Build <strong>TypeScript</strong> &amp; React apps.</p>",
};

/** Shape of `claude -p --output-format json` output (a single result object). */
function claudeJson(result: string, overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    duration_ms: 95_000,
    num_turns: 14,
    result,
    session_id: "3f1c2b9e-0000-4000-8000-000000000000",
    total_cost_usd: 0.42,
    ...overrides,
  });
}

/** A runner that records its call and answers with a canned process result. */
function runner(answer: Partial<CommandResult>) {
  const calls: Array<{ command: string; args: string[]; input: string; cwd: string }> = [];
  const run: CommandRunner = async (command, args, { input, cwd }) => {
    calls.push({ command, args, input, cwd });
    return { code: 0, stdout: "", stderr: "", timedOut: false, ...answer };
  };
  return { run, calls };
}

function provider(run: CommandRunner, existing: (path: string) => boolean = () => true) {
  return new ClaudeCodeProvider({
    run,
    exists: async (path) => existing(path),
    resumesDir: "/Users/me/Job Search/Resumes",
    skillDir: "/Users/me/.claude/skills/tailor-resume",
    workDir: "/tmp/tailoring",
  });
}

describe("ClaudeCodeProvider", () => {
  it("runs claude headless with the posting and reports the PDF and gaps from the result line", async () => {
    const pdf = "/Users/me/Job Search/Resumes/Victor_Querecuto_Resume_Figma_Software_Engineer_Full_Stack.pdf";
    const { run, calls } = runner({
      stdout: claudeJson(
        `Tailored for Figma.\n\n- Led with React work\n\nTAILORING_RESULT {"pdfPath": "${pdf}", "gaps": ["Kafka", "Rust"]}`,
      ),
    });

    const result = await provider(run).tailor(REQUEST);

    expect(result).toEqual({ ok: true, pdfPath: pdf, gaps: ["Kafka", "Rust"] });
    const [call] = calls;
    expect(call.command).toBe("claude");
    expect(call.cwd).toBe("/tmp/tailoring");
    expect(call.args).toEqual(expect.arrayContaining(["-p", "--output-format", "json"]));
    expect(call.args.join(" ")).toContain("--add-dir /Users/me/Job Search/Resumes");
    expect(call.input).toContain("tailor-resume");
    expect(call.input).toContain("Build TypeScript & React apps.");
    expect(call.input).toContain("Victor_Querecuto_Resume_Figma_Software_Engineer_Full_Stack.pdf");
  });

  it.each<[string, Partial<CommandResult>, RegExp]>([
    ["claude reports an error result", { code: 1, stdout: claudeJson("Credit balance is too low", { is_error: true, subtype: "error_during_execution" }) }, /Credit balance is too low/],
    ["the process fails without JSON", { code: 127, stderr: "zsh: command not found: claude" }, /command not found: claude/],
    ["the run times out", { code: null, timedOut: true }, /timed out/i],
    ["the reply has no result line", { stdout: claudeJson("I made the resume, it's in your folder.") }, /no TAILORING_RESULT/],
    ["the skill reports it couldn't finish", { stdout: claudeJson('TAILORING_RESULT {"error": "Chrome not found"}') }, /Chrome not found/],
  ])("fails when %s", async (_, answer, message) => {
    const { run } = runner(answer);
    const result = await provider(run).tailor(REQUEST);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });

  it("fails when the reported PDF isn't on disk", async () => {
    const { run } = runner({ stdout: claudeJson('TAILORING_RESULT {"pdfPath": "/nowhere/resume.pdf", "gaps": []}') });

    const result = await provider(run, () => false).tailor(REQUEST);

    expect(result).toEqual({ ok: false, error: expect.stringContaining("/nowhere/resume.pdf") });
  });
});
