import { decodeHtmlEntities } from "./ats/html";
import type { TailoringRequest } from "./ports";

/**
 * Prompt building and Resumes-folder naming shared by the ClaudeCodeProvider
 * and the manual bridge, so both ask for the same thing.
 */

/** Every tailored resume in the Resumes folder is named `Victor_Querecuto_Resume_<Company>_<Role>.pdf`. */
export const RESUME_FILE_PREFIX = "Victor_Querecuto_Resume_";

/** Marks the machine-readable last line of a headless run's reply. */
export const RESULT_MARKER = "TAILORING_RESULT";

const underscored = (text: string) => text.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** The file name the tailor-resume skill is asked to use, e.g. `Victor_Querecuto_Resume_Figma_Software_Engineer.pdf`. */
export function expectedResumeFileName(company: string, title: string): string {
  return `${RESUME_FILE_PREFIX}${underscored(company)}_${underscored(title)}.pdf`;
}

/**
 * Whether a Resumes-folder file looks like a tailored PDF for this Company. The
 * role part isn't checked: the skill abbreviates roles freely ("Sr_SWE").
 */
export function isResumeFileFor(fileName: string, company: string): boolean {
  const name = fileName.toLowerCase();
  return name.endsWith(".pdf") && name.startsWith(`${RESUME_FILE_PREFIX}${underscored(company)}_`.toLowerCase());
}

/** Plain text from a stored (HTML) job description. */
export function descriptionText(html: string): string {
  const text = html
    .replace(/<\s*(br|\/p|\/div|\/li|\/h[1-6]|\/ul|\/ol)\b[^>]*>/gi, "\n")
    .replace(/<\s*li\b[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "");
  return decodeHtmlEntities(text)
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface PromptOptions {
  resumesDir: string;
  /** Headless runs can't ask questions and must end with a machine-readable result line. */
  headless?: boolean;
}

export function buildTailoringPrompt(request: TailoringRequest, { resumesDir, headless = false }: PromptOptions): string {
  const fileName = expectedResumeFileName(request.company, request.title);
  const lines = [
    "Use the tailor-resume skill to tailor my resume to this job posting.",
    "",
    `Company: ${request.company}`,
    `Role: ${request.title}`,
    `Posting: ${request.url}`,
    "",
    `Save the final one-page PDF in ${resumesDir} as ${fileName}.`,
    "",
    "Job description:",
    "---",
    descriptionText(request.description),
    "---",
  ];
  if (headless) {
    lines.push(
      "",
      "You are running non-interactively: don't ask me anything and don't wait for confirmation.",
      "Instead of asking about gaps, list them. When you are done, end your reply with exactly one line:",
      `${RESULT_MARKER} {"pdfPath": "<absolute path of the PDF>", "gaps": ["<requirement my resume doesn't cover>", ...]}`,
      "If you could not produce the PDF, end with:",
      `${RESULT_MARKER} {"error": "<what went wrong>"}`,
    );
  }
  return lines.join("\n");
}
