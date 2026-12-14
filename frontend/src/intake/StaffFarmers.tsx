import { useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, writeStaff } from "../api/procurement";
import type { Application, Doc, Farm, PayoutAccount, Ticket } from "../farmer/api";
import { missingLabels } from "../farmer/api";
import { EmptyState } from "./presentation";

const documentLabels: Record<string, string> = {
  identity_front: "Identity proof (front)", identity_back: "Identity proof (back)", pan: "PAN card",
  land_record: "Land record or lease", bank_proof: "Cancelled cheque or passbook", certificate: "Organic / FPO certificate",
  farm_photo: "Farm photo", produce_photo: "Produce photo", evidence: "Dispute evidence",
};
const languages = { en: "English", hi: "Hindi", te: "Telugu" };
const fileUrl = (id: number) => `/api/v1/staff/supplier-documents/${id}/file/`;

interface StaffAccount extends PayoutAccount { supplier_id: number; supplier_username: string }
interface Review extends Application {
  username: string;
  farms: Farm[];
  documents: Doc[];
  payout_accounts: StaffAccount[];
  history: Array<{ from_status: string; to_status: string; reason: string; created_at: string }>;
}

/** The full onboarding application, shown to procurement before they approve or return it. */
export function ApplicationReview({ supplierId }: { supplierId: number }) {
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState("");
  useEffect(() => {
    intakeRequest<Review>(`staff/supplier-profiles/${supplierId}/application/`).then(setReview).catch((cause) => setError(staffError(cause)));
  }, [supplierId]);
  if (error) return <p className="intake-error" role="alert">{error}</p>;
  if (!review) return <p role="status">Loading application…</p>;
  const photos = review.documents.filter((document) => document.kind === "farm_photo");
  return (
    <div className="staff-application">
      <dl className="facts">
        <div><dt>Name</dt><dd>{review.full_name || "—"}</dd></div>
        <div><dt>Type</dt><dd>{review.supplier_type === "fpo" ? `FPO · ${review.fpo_name || "name missing"}` : "Individual farmer"}</dd></div>
        <div><dt>Mobile</dt><dd>{review.mobile ? `+91 ${review.mobile}` : "—"}</dd></div>
        <div><dt>Location</dt><dd>{[review.village, review.district, review.pin_code].filter(Boolean).join(", ") || "—"}</dd></div>
        <div><dt>Prefers</dt><dd>{languages[review.language]}{review.notify_voice_calls ? " · voice calls on" : ""}</dd></div>
        <div><dt>Submitted</dt><dd>{review.submitted_at ? new Date(review.submitted_at).toLocaleString("en-IN") : "Not submitted"}</dd></div>
      </dl>
      {review.missing.length > 0 && <p className="p5-warning">Missing: {review.missing.map((key) => missingLabels[key] ?? key).join(", ")}</p>}
      <h4>Farms</h4>
      {review.farms.length === 0 && <p className="intake-muted">No farms registered.</p>}
      <ul className="p5-rows">
        {review.farms.map((farm) => (
          <li key={farm.id}>
            <strong>{farm.name}</strong> · {Number(farm.area_acres)} acres · {farm.farming_type}{farm.is_primary ? " · primary" : ""}
            <br />{farm.crops.map((entry) => `${entry.crop} (${Number(entry.acres)} ac)`).join(", ") || "No crops"}
            {farm.latitude && <><br /><a href={`https://www.google.com/maps?q=${farm.latitude},${farm.longitude}`} target="_blank" rel="noreferrer">{farm.latitude}, {farm.longitude}</a>{farm.hub_distance_km !== null && ` · ${farm.hub_distance_km} km to hub${farm.within_radius ? "" : " (outside radius)"}`}</>}
          </li>
        ))}
      </ul>
      <h4>Documents</h4>
      <ul className="p5-rows">
        {review.documents.filter((document) => document.kind !== "farm_photo").map((document) => (
          <li key={document.id}><a href={fileUrl(document.id)} target="_blank" rel="noreferrer">{documentLabels[document.kind] ?? document.kind}</a> · {document.name}</li>
        ))}
      </ul>
      {photos.length > 0 && (
        <div className="staff-photos">
          {photos.map((photo, index) => <a key={photo.id} href={fileUrl(photo.id)} target="_blank" rel="noreferrer"><img src={fileUrl(photo.id)} alt={`Farm photo ${index + 1}`} loading="lazy" /></a>)}
        </div>
      )}
      <h4>Bank accounts</h4>
      {review.payout_accounts.length === 0 && <p className="intake-muted">No bank account added.</p>}
      <ul className="p5-rows">
        {review.payout_accounts.map((account) => (
          <li key={account.id}>{account.bank_name} · {account.account_number} · {account.ifsc} · {account.holder_name}{account.upi_id ? ` · UPI ${account.upi_id}` : ""} · <strong>{account.status}</strong>{account.is_primary ? " · primary" : ""}</li>
        ))}
      </ul>
      {review.history.length > 0 && (
        <>
          <h4>Review history</h4>
          <ul className="p5-rows">{review.history.map((entry, index) => <li key={index}>{entry.from_status} → {entry.to_status} · {entry.reason}</li>)}</ul>
        </>
      )}
    </div>
  );
}

/** Finance verifies a farmer's bank account before settlements are paid into it. */
export function PayoutAccountsReview() {
  const [rows, setRows] = useState<StaffAccount[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState<number>();
  async function load() {
    try { setRows(await intakeRequest<StaffAccount[]>("staff/payout-accounts/?status=pending")); } catch (cause) { setError(staffError(cause)); }
  }
  useEffect(() => { void load(); }, []);
  async function decide(id: number, status: "verified" | "rejected", reason = "") {
    setBusy(true);
    setError("");
    try {
      await writeStaff(`staff/payout-accounts/${id}/review/`, { status, reason });
      setRejecting(undefined);
      await load();
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(false);
    }
  }
  function reject(event: FormEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    void decide(id, "rejected", String(new FormData(event.currentTarget).get("reason")));
  }
  return (
    <section className="intake p5-workspace intake-card panel-section" aria-labelledby="payout-accounts-title">
      <div className="panel-head">
        <h2 id="payout-accounts-title">Farmer bank accounts to verify {rows && <span className="count-pill">{rows.length}</span>}</h2>
        <p className="intake-muted">Check each account against the farmer's passbook or cancelled cheque before payouts use it.</p>
      </div>
      {error && <p className="intake-error" role="alert">{error}</p>}
      {!rows && !error && <p role="status">Loading bank accounts…</p>}
      {rows?.length === 0 && <EmptyState title="No bank accounts waiting." />}
      <ul className="queue-rows">
        {rows?.map((account) => (
          <li key={account.id}>
            <span className="queue-row-text">
              <strong>{account.supplier_username} · {account.bank_name}</strong>
              <span className="intake-muted">{account.holder_name} · {account.account_number} · {account.ifsc}{account.upi_id ? ` · UPI ${account.upi_id}` : ""}</span>
            </span>
            {rejecting === account.id ? (
              <form className="p5-form-pair" onSubmit={(event) => reject(event, account.id)}>
                <label>Rejection reason<input name="reason" required maxLength={500} disabled={busy} /></label>
                <button disabled={busy} className="intake-danger">Reject account</button>
                <button type="button" className="staff-outline" onClick={() => setRejecting(undefined)}>Cancel</button>
              </form>
            ) : (
              <span className="intake-actions">
                <button type="button" disabled={busy} onClick={() => void decide(account.id, "verified")}
                  aria-label={`Verify ${account.bank_name} account for ${account.supplier_username}`}>Verify</button>
                <button type="button" className="staff-outline" disabled={busy} onClick={() => setRejecting(account.id)}>Reject</button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

interface StaffTicket extends Ticket { supplier_id: number; supplier_username: string }
const ticketStates = { open: "Open", in_review: "In review", resolved: "Resolved" };
const categories = {
  support: "Support", qc_dispute: "QC dispute", weight_dispute: "Weight dispute", rate_dispute: "Rate dispute", missing_payment: "Missing payment",
};

/** Farmer support requests and disputes; procurement and finance answer from the same queue. */
export function SupplierTickets({ heading = "h2" }: { heading?: "h1" | "h2" }) {
  const [rows, setRows] = useState<StaffTicket[]>();
  const [filter, setFilter] = useState<"active" | "resolved">("active");
  const [open, setOpen] = useState<number>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    try { setRows(await intakeRequest<StaffTicket[]>("staff/supplier-tickets/")); } catch (cause) { setError(staffError(cause)); }
  }
  useEffect(() => { void load(); }, []);
  async function reply(event: FormEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    setBusy(true);
    setError("");
    try {
      await writeStaff(`staff/supplier-tickets/${id}/messages/`, { body: fields.get("body"), ...(submitter?.value ? { status: submitter.value } : {}) });
      form.reset();
      await load();
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(false);
    }
  }
  const Heading = heading;
  const shown = rows?.filter((ticket) => (filter === "resolved") === (ticket.status === "resolved"));
  return (
    <section className="intake p5-workspace intake-card panel-section" aria-labelledby="supplier-tickets-title">
      <div className="panel-head">
        <Heading id="supplier-tickets-title">Farmer support & disputes</Heading>
        <p className="intake-muted">Reply to farmers about pickups, QC results and payments. Farmers see replies and status in their app.</p>
      </div>
      <div className="chips" role="group" aria-label="Request status">
        {(["active", "resolved"] as const).map((value) => (
          <button key={value} type="button" className="chip" aria-pressed={filter === value} onClick={() => setFilter(value)}>
            {value === "active" ? "Open" : "Resolved"} <span className="count-pill">{rows?.filter((ticket) => (value === "resolved") === (ticket.status === "resolved")).length ?? 0}</span>
          </button>
        ))}
      </div>
      {error && <p className="intake-error" role="alert">{error}</p>}
      {!rows && !error && <p role="status">Loading farmer requests…</p>}
      {shown?.length === 0 && <EmptyState title={filter === "active" ? "No open farmer requests." : "No resolved requests yet."} />}
      {shown?.map((ticket) => (
        <article key={ticket.id} className="intake-card intake-row" aria-label={ticket.subject}>
          <div className="intake-heading">
            <h3>{ticket.subject} <span className="intake-byline">{ticket.supplier_username}</span></h3>
            <span className={`intake-status intake-status--${ticket.status === "resolved" ? "approved" : ticket.status === "open" ? "pending" : "submitted"}`}>{ticketStates[ticket.status]}</span>
          </div>
          <p className="intake-muted">#{ticket.id} · {categories[ticket.category]}{ticket.reason ? ` · ${ticket.reason}` : ""}{ticket.order_id ? ` · PO-${String(ticket.order_id).padStart(4, "0")}` : ""}</p>
          <button type="button" className="intake-outline" aria-expanded={open === ticket.id} onClick={() => setOpen(open === ticket.id ? undefined : ticket.id)}>
            {open === ticket.id ? "Hide conversation" : `View conversation (${ticket.messages.length})`}
          </button>
          {open === ticket.id && (
            <>
              <ol className="staff-history">
                {ticket.messages.map((entry) => (
                  <li key={entry.id}><strong>{entry.from_staff ? "Team" : ticket.supplier_username}</strong> · {new Date(entry.created_at).toLocaleString("en-IN")}<p>{entry.body}</p></li>
                ))}
              </ol>
              {ticket.attachments.length > 0 && <p>{ticket.attachments.map((id, index) => <a key={id} href={fileUrl(id)} target="_blank" rel="noreferrer">Evidence {index + 1} </a>)}</p>}
              <form onSubmit={(event) => void reply(event, ticket.id)}>
                <label>Reply to {ticket.supplier_username}<textarea name="body" required maxLength={1000} rows={2} disabled={busy} /></label>
                <div className="intake-actions">
                  <button type="submit" disabled={busy}>Send reply</button>
                  {ticket.status !== "resolved" && <button type="submit" value="resolved" className="intake-outline" disabled={busy}>Reply and resolve</button>}
                </div>
              </form>
            </>
          )}
        </article>
      ))}
    </section>
  );
}
