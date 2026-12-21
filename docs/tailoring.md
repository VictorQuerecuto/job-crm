# Tailoring: headless `claude -p` and the manual bridge

How the v1 `ClaudeCodeProvider` (`src/adapters/claude-code.ts`) runs the `tailor-resume` skill, and the tool permissions it needs. This answers the open item in `docs/DESIGN.md` about headless skills and permission prompts. The answer is **provisional until the smoke test has been run** on Victor's machine (see the end of this doc).

## The run

Clicking **Tailor** moves the Application to Tailoring and runs, in the app's server process:

```
claude -p --output-format json --no-session-persistence \
  --add-dir "~/Downloads/Documents/Job Search/Resumes" \
  --add-dir "~/.claude/skills/tailor-resume" \
  --allowedTools <list below>
```

- The prompt goes in on **stdin**. It names the skill, the Company, role, posting URL, the job description as plain text, and the file name to use (`Victor_Querecuto_Resume_<Company>_<Role>.pdf`).
- The working folder is `data/tailoring/` (git-ignored). The skill leaves each resume's HTML source there.
- The run is killed after 15 minutes.
- The headless prompt asks Claude to list gaps rather than ask about them, and to end its reply with one line: `TAILORING_RESULT {"pdfPath": "...", "gaps": [...]}` (or `{"error": "..."}`). The provider reads that line from the JSON `result`, and checks that the PDF exists before reporting success.

## Tool permissions

With `--print`, any tool call that would prompt is denied, so the run only gets what is pre-approved:

| Permission | Why |
|---|---|
| `--add-dir <Resumes folder>` | The skill reads past resumes and copies the final PDF here. It is outside the working folder. |
| `--add-dir <skill folder>` | Read `references/master-profile.md` and `assets/template.html`, and run `scripts/render.sh`. |
| `Skill` | Load the `tailor-resume` user skill. |
| `Read`, `Glob`, `Grep` | Read the master profile, template and past resumes. |
| `Write`, `Edit` | Write and trim the tailored HTML in the working folder. |
| `Bash(<skill>/scripts/render.sh *)` (plus `bash …` and `~/…` forms) | Render the HTML to PDF with headless Chrome. |
| `Bash(cp *)`, `Bash(ls *)`, `Bash(mkdir *)` | Copy the PDF into the Resumes folder and look for past resumes. |
| `Bash(strings *)`, `Bash(pdftotext *)` | Check the page count or read a PDF back. |

Bash is limited to these command prefixes rather than allowed outright. If the smoke test shows the skill needs another command, add it to `allowedTools()` in `src/adapters/claude-code.ts` and to this table.

**Skills:** user skills in `~/.claude/skills/` are expected to load in `-p` mode as long as `--bare` and `--setting-sources` are not used (both can stop user configuration loading). The provider uses neither.

## Manual bridge

When a run fails, the Application returns to Saved with the error shown, and the Application page offers:

1. **Copy prompt**: the same prompt as the headless run, without the machine-readable instructions, to paste into an interactive Claude Code session.
2. **Resumes folder watch**: the page polls every 5 seconds and links the newest PDF named `Victor_Querecuto_Resume_<Company>_*.pdf` that was modified after tailoring last started. The role part of the name isn't checked, because the skill abbreviates roles (`Sr_SWE`).

## Verifying (opt-in smoke test)

```
npm run test:smoke:tailoring
```

This runs the real provider once on a sample posting for "Smoke Test Co". It **uses your Claude plan and writes a real PDF** (`Victor_Querecuto_Resume_Smoke_Test_Co_*.pdf`) to the Resumes folder; delete it afterwards. It never runs in `npm test` or `npm run test:smoke`. A pass confirms that the skill loads headless and that the Resumes folder is writable without prompts. If it fails, the error says which step failed: a denied tool shows up in Claude's reply or as a missing `TAILORING_RESULT` line.
