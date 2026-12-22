import type { AnchorHTMLAttributes, ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

/** Base components. Styling lives in src/app/globals.css and follows docs/DESIGN.md. */

type Variant = "primary" | "secondary";

export function Card({ children, muted, as: Tag = "div" }: { children: ReactNode; muted?: boolean; as?: "div" | "article" | "section" }) {
  return <Tag className={muted ? "card card--muted" : "card"}>{children}</Tag>;
}

export function PillButton({ variant = "primary", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button className={cx("pill-button", `pill-button--${variant}`, className)} {...props} />;
}

/** A link styled as a pill button. External links open in a new tab. */
export function PillLink({ variant = "secondary", className, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: Variant }) {
  const external = props.href?.startsWith("http");
  return (
    <a
      className={cx("pill-button", `pill-button--${variant}`, className)}
      {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
      {...props}
    />
  );
}

/** Large rounded field with its action button inside on the right (search, "paste a URL"). */
export function PillInput({ action, ...props }: InputHTMLAttributes<HTMLInputElement> & { action: ReactNode }) {
  return (
    <div className="pill-input">
      <input {...props} />
      {action}
    </div>
  );
}

export function StatusPill({ tone = "neutral", children }: { tone?: "neutral" | "success" | "info"; children: ReactNode }) {
  return <span className={`status-pill status-pill--${tone}`}>{children}</span>;
}

/** Small uppercase, widely tracked monospace label. Pass several items to get "A · B · C". */
export function MetaLabel({ items }: { items: Array<string | null | undefined | false> }) {
  return <span className="meta-label">{items.filter(Boolean).join(" · ")}</span>;
}

function cx(...names: Array<string | undefined | false>) {
  return names.filter(Boolean).join(" ");
}

/** A filter chip: a pill link that is filled when active. */
export function Chip({ active, className, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { active?: boolean }) {
  return <a className={cx("chip", active && "chip--active", className)} aria-current={active ? "true" : undefined} {...props} />;
}
