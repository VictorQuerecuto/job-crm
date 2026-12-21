/**
 * Allowlist sanitizer for Job descriptions, which are third-party HTML saved at
 * sync time. Keeps basic formatting, strips every attribute except safe link
 * hrefs, and removes executable or embedded content entirely.
 */

const ALLOWED = new Set([
  "a", "b", "blockquote", "br", "code", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6",
  "hr", "i", "li", "ol", "p", "pre", "span", "strong", "sub", "sup", "table", "tbody",
  "td", "th", "thead", "tr", "u", "ul",
]);
const VOID = new Set(["br", "hr"]);
const DROP_WITH_CONTENT = ["script", "style", "iframe", "object", "embed", "noscript", "template", "svg", "math", "textarea", "select"];

/** An attribute value may be quoted and contain `>`. */
const ATTRS = `(?:"[^"]*"|'[^']*'|[^'">])*`;
const TAG = new RegExp(`<(/?)([a-zA-Z][a-zA-Z0-9]*)(${ATTRS})>`, "g");
const HREF = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

export function sanitizeDescription(html: string): string {
  let out = html.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  for (const tag of DROP_WITH_CONTENT) {
    out = out.replace(new RegExp(`<${tag}\\b${ATTRS}>[\\s\\S]*?(?:</${tag}\\s*>|$)`, "gi"), "");
    out = out.replace(new RegExp(`</?${tag}\\b${ATTRS}>`, "gi"), "");
  }
  return out.replace(TAG, (_, closing: string, rawName: string, attrs: string) => {
    const name = rawName.toLowerCase();
    if (!ALLOWED.has(name)) return "";
    if (closing) return VOID.has(name) ? "" : `</${name}>`;
    if (name === "a") {
      const m = HREF.exec(attrs);
      const href = m ? (m[1] ?? m[2] ?? m[3]).trim() : "";
      return /^https?:\/\//i.test(href) && !/["<>]/.test(href)
        ? `<a href="${href}" target="_blank" rel="noreferrer">`
        : "<a>";
    }
    return `<${name}>`;
  });
}
