import { useId, useRef, useState, type ReactNode } from "react";
import { documentUrl, message, uploadDocument, type Doc, type DocumentKind } from "./api";
import { Link } from "./router";

// Lucide-style outline icons on a 24px grid (1.8px stroke, round caps), per the Farm2Apartment design tokens.
const paths = {
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",
  sprout: "M7 20h10M10 20c5.5-2.5.8-6.4 3-10M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8zM14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z",
  truck: "M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2M15 18H9M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62L18.3 9.38a1 1 0 0 0-.78-.38H14M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  banknote: "M2 6h20v12H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 12h.01M18 12h.01",
  user: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  mic: "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3",
  plus: "M5 12h14M12 5v14",
  check: "M20 6 9 17l-5-5",
  checkCircle: "M22 11.08V12a10 10 0 1 1-5.93-9.14M22 4 12 14.01l-3-3",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  x: "M18 6 6 18M6 6l12 12",
  xCircle: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM15 9l-6 6M9 9l6 6",
  back: "m12 19-7-7 7-7M19 12H5",
  forward: "M5 12h14m-7-7 7 7-7 7",
  chevron: "m9 18 6-6-6-6",
  camera: "M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
  pin: "M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0zM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  locate: "M2 12h3M19 12h3M12 2v3M12 19v3M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  scale: "m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1zM2 16l3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1zM7 21h10M12 3v18M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2",
  bank: "M3 22h18M6 18v-7M10 18v-7M14 18v-7M18 18v-7M12 2l8 5H4z",
  shield: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1zM9 12l2 2 4-4",
  calendar: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  help: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01",
  chat: "M7.9 20A9 9 0 1 0 4 16.1L2 22z",
  globe: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z",
  alert: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01",
  file: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7zM14 2v4a2 2 0 0 0 2 2h4M16 13H8M16 17H8M10 9H8",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  share: "M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13",
  edit: "M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z",
  crate: "M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73zM12 22V12M3.3 7 12 12l8.7-5M7.5 4.27l9 5.15",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
  history: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2",
  sliders: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4",
  leaf: "M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10ZM2 21c0-3 1.85-5.36 5.08-6",
  volume: "M11 5 6 9H2v6h4l5 4zM15.54 8.46a5 5 0 0 1 0 7.07",
  trash: "M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2",
  send: "m22 2-7 20-4-9-9-4zM22 2 11 13",
  stop: "M6 6h12v12H6z",
  printer: "M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z",
  copy: "M8 8h12v12H8zM4 16V4h12",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  bell: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0",
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={"fm-icon" + (className ? " " + className : "")} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={paths[name]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Page({ title, eyebrow, lede, back, actions, children, wide }: {
  title: string; eyebrow?: string; lede?: ReactNode; back?: { to: string; label: string }; actions?: ReactNode;
  children: ReactNode; wide?: boolean;
}) {
  return (
    <section className={"fm-page" + (wide ? " fm-page--wide" : "")} aria-labelledby="fm-page-title">
      <header className="fm-page-head">
        {back && <Link className="fm-back" to={back.to}><Icon name="back" size={18} /> {back.label}</Link>}
        <div className="fm-page-title">
          <div>
            {eyebrow && <p className="fm-eyebrow">{eyebrow}</p>}
            <h1 id="fm-page-title" tabIndex={-1}>{title}</h1>
            {lede && <p className="fm-lede">{lede}</p>}
          </div>
          {actions && <div className="fm-page-actions">{actions}</div>}
        </div>
      </header>
      {children}
    </section>
  );
}

export function Card({ children, className, label, tone }: {
  children: ReactNode; className?: string; label?: string; tone?: "brand" | "soft" | "warn" | "danger";
}) {
  return (
    <section className={"fm-card" + (tone ? ` fm-card--${tone}` : "") + (className ? " " + className : "")} aria-label={label}>
      {children}
    </section>
  );
}

export type Tone = "success" | "warning" | "danger" | "neutral" | "info" | "brand";

export function Chip({ tone = "neutral", children, icon }: { tone?: Tone; children: ReactNode; icon?: IconName }) {
  return <span className={`fm-chip fm-chip--${tone}`}>{icon && <Icon name={icon} size={14} />}{children}</span>;
}

export function Kpi({ label, value, note, icon, tone, to }: {
  label: string; value: ReactNode; note?: ReactNode; icon?: IconName; tone?: "accent" | "warn" | "brand"; to?: string;
}) {
  const body = (
    <>
      <span className="fm-kpi-top">
        <span className="fm-kpi-label">{label}</span>
        {icon && <span className="fm-kpi-icon"><Icon name={icon} /></span>}
      </span>
      <span className="fm-kpi-value">{value}</span>
      {note && <span className="fm-kpi-note">{note}</span>}
    </>
  );
  const className = "fm-kpi" + (tone ? ` fm-kpi--${tone}` : "");
  return to ? <Link to={to} className={className}>{body}</Link> : <div className={className}>{body}</div>;
}

export function Steps({ step, total, label }: { step: number; total: number; label?: string }) {
  return (
    <div className="fm-steps">
      <p className="fm-eyebrow">Step {step} of {total}{label ? ` · ${label}` : ""}</p>
      <div className="fm-steps-bar" role="progressbar" aria-label="Onboarding progress" aria-valuemin={1} aria-valuemax={total} aria-valuenow={step}>
        {Array.from({ length: total }, (_, index) => <span key={index} className={index < step ? "is-done" : undefined} />)}
      </div>
    </div>
  );
}

export function Notice({ tone = "info", title, children, icon, action }: {
  tone?: Tone; title?: string; children?: ReactNode; icon?: IconName; action?: ReactNode;
}) {
  const fallback: Record<Tone, IconName> = {
    success: "checkCircle", warning: "clock", danger: "alert", neutral: "info", info: "info", brand: "shield",
  };
  return (
    <div className={`fm-notice fm-notice--${tone}`} role={tone === "danger" ? "alert" : undefined}>
      <Icon name={icon ?? fallback[tone]} />
      <div className="fm-notice-body">
        {title && <strong>{title}</strong>}
        {children && <div>{children}</div>}
        {action}
      </div>
    </div>
  );
}

export function Status({ text }: { text: string }) {
  return <p className="fm-status" role="status">{text}</p>;
}

export function ErrorLine({ text, retry }: { text: string; retry?: () => void }) {
  if (!text) return null;
  return (
    <div className="fm-error" role="alert">
      <Icon name="alert" size={18} /><span>{text}</span>
      {retry && <button type="button" className="fm-button fm-button--ghost" onClick={retry}>Try again</button>}
    </div>
  );
}

export function Loading({ what }: { what: string }) {
  return <p className="fm-loading" role="status"><span className="fm-spinner" aria-hidden="true" />Loading {what}…</p>;
}

export function Empty({ title, children, action, icon = "crate" }: { title: string; children?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="fm-empty">
      <span className="fm-empty-icon"><Icon name={icon} /></span>
      <p className="fm-empty-title">{title}</p>
      {children && <p className="fm-muted">{children}</p>}
      {action}
    </div>
  );
}

export interface FieldProps { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }

export function Field({ label, hint, error, children, optional, id }: {
  label: string; hint?: ReactNode; error?: string; children: (props: FieldProps) => ReactNode;
  optional?: boolean; id?: string;
}) {
  const auto = useId();
  const fieldId = id ?? auto;
  const describedBy = [hint ? fieldId + "-hint" : "", error ? fieldId + "-error" : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className="fm-field">
      <label htmlFor={fieldId}>{label}{optional && <span className="fm-optional"> (optional)</span>}</label>
      {children({ id: fieldId, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {hint && <span className="fm-hint" id={fieldId + "-hint"}>{hint}</span>}
      {error && <span className="fm-field-error" id={fieldId + "-error"}>{error}</span>}
    </div>
  );
}

export function Tabs<T extends string>({ value, options, onChange, label }: {
  value: T; options: Array<{ value: T; label: string; count?: number }>; onChange: (value: T) => void; label: string;
}) {
  return (
    <div className="fm-tabs-seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
          {option.label}{option.count !== undefined && <span className="fm-count">{option.count}</span>}
        </button>
      ))}
    </div>
  );
}

export interface TimelineItem { title: string; detail?: ReactNode; state: "done" | "current" | "upcoming" }

export function Timeline({ items, label }: { items: TimelineItem[]; label: string }) {
  return (
    <ol className="fm-timeline" aria-label={label}>
      {items.map((item, index) => (
        <li key={index} className={`is-${item.state}`}>
          <span className="fm-timeline-dot" aria-hidden="true">{item.state === "done" ? <Icon name="check" size={14} /> : index + 1}</span>
          <div>
            <p className="fm-timeline-title">{item.title}
              <span className="sr-only"> — {item.state === "done" ? "completed" : item.state === "current" ? "in progress" : "upcoming"}</span>
            </p>
            {item.detail && <div className="fm-muted">{item.detail}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="fm-facts">
      {rows.map(([term, detail]) => <div key={term}><dt>{term}</dt><dd>{detail}</dd></div>)}
    </dl>
  );
}

export function Thumb({ id, alt, url = documentUrl }: { id: number; alt: string; url?: (id: number) => string }) {
  return <img className="fm-thumb" src={url(id)} alt={alt} loading="lazy" />;
}

/** Picks a photo (camera on phones) or PDF, uploads it, and reports the stored document. */
export function UploadButton({ kind, label, links, onUploaded, accept = "image/*,application/pdf", capture, disabled, variant = "outline" }: {
  kind: DocumentKind; label: string; links?: { farm_id?: number; offer_id?: number; ticket_id?: number };
  onUploaded: (document: Doc) => void; accept?: string; capture?: boolean; disabled?: boolean; variant?: "outline" | "primary";
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function choose(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      onUploaded(await uploadDocument(kind, file, links));
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }
  return (
    <div className="fm-upload">
      <input ref={input} type="file" accept={accept} capture={capture ? "environment" : undefined} hidden
        onChange={(event) => void choose(event.currentTarget.files?.[0])} />
      <button type="button" className={`fm-button fm-button--${variant}`} disabled={disabled || busy} onClick={() => input.current?.click()}>
        <Icon name={capture ? "camera" : "upload"} size={18} />{busy ? "Uploading…" : label}
      </button>
      {error && <span className="fm-field-error" role="alert">{error}</span>}
    </div>
  );
}

export function Stepper({ value, onChange, steps, unit, label, min = 0 }: {
  value: number; onChange: (value: number) => void; steps: number[]; unit: string; label: string; min?: number;
}) {
  return (
    <div className="fm-stepper" role="group" aria-label={label}>
      {steps.map((step) => (
        <button key={step} type="button" className="fm-button fm-button--chip" disabled={value + step < min}
          onClick={() => onChange(Math.max(min, Math.round((value + step) * 1000) / 1000))}>
          {step > 0 ? "+" : "−"}{Math.abs(step)} {unit}
        </button>
      ))}
    </div>
  );
}
