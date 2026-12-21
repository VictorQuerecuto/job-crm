import { describe, expect, it } from "vitest";
import { sanitizeDescription } from "./sanitize-html";

describe("sanitizeDescription", () => {
  it("keeps formatting tags and safe links, dropping attributes", () => {
    expect(
      sanitizeDescription(
        '<div class="content-intro"><h2 style="x">About</h2><p>We <strong>build</strong> <a href="https://acme.com/jobs" onclick="evil()">tools</a>.</p><ul><li>One</li></ul><br/></div>',
      ),
    ).toBe(
      '<div><h2>About</h2><p>We <strong>build</strong> <a href="https://acme.com/jobs" target="_blank" rel="noreferrer">tools</a>.</p><ul><li>One</li></ul><br></div>',
    );
  });

  it("removes scripts, styles, frames and their contents", () => {
    expect(
      sanitizeDescription('<p>Hi</p><script>alert(1)</script><style>p{}</style><iframe src="x"></iframe><!-- note -->'),
    ).toBe("<p>Hi</p>");
  });

  it("drops disallowed tags but keeps their text, and drops unsafe links", () => {
    expect(sanitizeDescription('<img src=x onerror="alert(1)"><form>Text</form><a href="javascript:alert(1)">x</a>')).toBe(
      "Text<a>x</a>",
    );
  });

  it("is not fooled by > inside quoted attributes", () => {
    expect(sanitizeDescription('<p title="a>b" onmouseover="alert(1)">ok</p>')).toBe("<p>ok</p>");
  });
});
