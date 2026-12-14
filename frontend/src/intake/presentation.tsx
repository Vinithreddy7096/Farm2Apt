import type { ReactNode } from "react";
import type { Offer, OfferState, SupplierStatus } from "../api/intake";

export const statusLabels: Record<SupplierStatus | OfferState, string> = {
  pending: "Pending",
  approved: "Approved",
  suspended: "Suspended",
  submitted: "Submitted",
  reviewed: "Reviewed",
  declined: "Declined",
  returned: "Needs changes",
  withdrawn: "Withdrawn",
};

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });

export function Status({ status }: { status: SupplierStatus | OfferState }) {
  return <span className={`intake-status intake-status--${status}`}>{statusLabels[status]}</span>;
}

export function OfferSummary({ offer }: { offer: Offer }) {
  return (
    <dl className="facts">
      <div><dt>Quantity</dt><dd>{Number(offer.quantity).toLocaleString("en-IN")} {offer.unit}</dd></div>
      <div><dt>Rate</dt><dd>{rupees.format(offer.expected_price_paise / 100)} / {offer.unit}</dd></div>
      <div><dt>Harvest</dt><dd>{dateFormat.format(new Date(offer.harvest_start))} – {dateFormat.format(new Date(offer.harvest_end))}</dd></div>
    </dl>
  );
}

export function PageHead({ heading, title, eyebrow, children, actions }: {
  heading: "h1" | "h2" | "h3"; title: string; eyebrow?: string; children?: ReactNode; actions?: ReactNode;
}) {
  const Heading = heading;
  return (
    <header className={actions ? "page-head page-head--actions" : "page-head"}>
      <div className="page-head-text">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <Heading>{title}</Heading>
        {children && <p className="page-sub">{children}</p>}
      </div>
      {actions && <div className="page-head-actions">{actions}</div>}
    </header>
  );
}

export function Metric({ label, value, note, tone }: {
  label: string; value: ReactNode; note?: string; tone?: "accent" | "warn" | "danger";
}) {
  return (
    <div className={`metric${tone ? ` metric--${tone}` : ""}`}>
      <span className="metric-label">{label}</span>
      <span className="metric-value">{value}</span>
      {note && <span className="metric-note">{note}</span>}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20"><path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" d="M4 13h4l1.5 2.5h5L16 13h4M4 13l2.5-7h11L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5Z" /></svg>
      </span>
      <p className="empty-title">{title}</p>
      {children && <p className="intake-muted">{children}</p>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}
