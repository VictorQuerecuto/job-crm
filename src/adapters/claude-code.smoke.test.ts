import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { ClaudeCodeProvider, DEFAULT_RESUMES_DIR } from "./claude-code";

/**
 * Opt-in: runs the real `claude -p` with the tailor-resume skill on one sample
 * posting. It uses your Claude plan and writes a real PDF to the Resumes folder,
 * so it only runs with `npm run test:smoke:tailoring` (SMOKE_TAILORING=1).
 * See docs/tailoring.md for what it verifies.
 */
describe.skipIf(!process.env.SMOKE_TAILORING)("ClaudeCodeProvider smoke", () => {
  it("tailors a resume headless and writes the PDF to the Resumes folder", { timeout: 16 * 60_000 }, async () => {
    const result = await new ClaudeCodeProvider().tailor({
      company: "Smoke Test Co",
      title: "Software Engineer",
      url: "https://example.com/jobs/smoke-test",
      description: `<p>Smoke Test Co is hiring a Software Engineer to build internal tools.</p>
<ul><li>3+ years building web applications with TypeScript and React</li>
<li>Experience with REST APIs and SQL databases</li>
<li>Familiarity with AWS</li><li>Nice to have: Kafka</li></ul>`,
    });

    if (!result.ok) throw new Error(result.error);
    expect(result.pdfPath.startsWith(DEFAULT_RESUMES_DIR)).toBe(true);
    expect(result.pdfPath).toMatch(/Victor_Querecuto_Resume_Smoke_Test_Co_.*\.pdf$/);
    expect(existsSync(result.pdfPath)).toBe(true);
    expect(Array.isArray(result.gaps)).toBe(true);
  });
});
