import { useState, type FormEvent } from "react";
import { orderPath, staffError, writeStaff, type Receipt, type ReceivingOrder } from "../api/procurement";

const empty = { accepted: "0", rejected: "0", quarantined: "0", rejected_reason: "", quarantine_reason: "" };

export default function ReceiptForm({ order, busy, setSaving, onPosted }: {
  order: ReceivingOrder;
  busy: boolean;
  setSaving: (saving: boolean) => void;
  onPosted: (code: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(empty);
  const [key, setKey] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");

  function field(name: keyof typeof empty, value: string) {
    setDraft((previous) => ({ ...previous, [name]: value }));
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const total = Number(draft.accepted) + Number(draft.rejected) + Number(draft.quarantined);
    if (total <= 0 || Math.round(total * 1000) > Math.round(Number(order.remaining_quantity) * 1000)) {
      setError("Enter a positive total within the remaining order quantity.");
      return;
    }
    if (!key) setKey(crypto.randomUUID());
    setConfirm(true);
  }

  async function post() {
    setSaving(true);
    setError("");
    try {
      const receipt = await writeStaff<Receipt>(orderPath(order.id) + "receipts/", {
        ...draft, unit: order.unit, request_key: key,
        rejected_reason: Number(draft.rejected) ? draft.rejected_reason : "",
        quarantine_reason: Number(draft.quarantined) ? draft.quarantine_reason : "",
      });
      await onPosted(receipt.lot.code);
      setDraft(empty);
      setKey("");
      setConfirm(false);
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="intake-card receipt-card">
      <h3>Partial receipt split</h3>
      <p className="intake-muted">All quantities are in {order.unit}. Each disposition counts toward the order balance.</p>
      {error && <p role="alert" className="intake-error">{error}</p>}
      {confirm ? (
        <div className="intake-review">
          <p>Post {draft.accepted} accepted, {draft.rejected} rejected and {draft.quarantined} quarantined ({order.unit})?</p>
          <div className="intake-actions">
            <button type="button" disabled={busy} onClick={() => void post()}>Confirm receipt</button>
            <button type="button" disabled={busy} className="intake-outline" onClick={() => setConfirm(false)}>Edit receipt</button>
          </div>
        </div>
      ) : (
        <form onSubmit={review}>
          <fieldset className="intake-fields" disabled={busy}>
            <div className="receipt-split">
              <label>Accepted quantity<input type="number" min="0" step="0.001" required value={draft.accepted} onChange={(event) => field("accepted", event.target.value)} /></label>
              <label>Rejected quantity<input type="number" min="0" step="0.001" required value={draft.rejected} onChange={(event) => field("rejected", event.target.value)} /></label>
              <label>Quarantined quantity<input type="number" min="0" step="0.001" required value={draft.quarantined} onChange={(event) => field("quarantined", event.target.value)} /></label>
            </div>
            {Number(draft.rejected) > 0 && <label>Rejection reason<textarea value={draft.rejected_reason} required rows={2} maxLength={500} onChange={(event) => field("rejected_reason", event.target.value)} /></label>}
            {Number(draft.quarantined) > 0 && <label>Quarantine reason<textarea value={draft.quarantine_reason} required rows={2} maxLength={500} onChange={(event) => field("quarantine_reason", event.target.value)} /></label>}
            <div className="form-actions"><button type="submit">Review receipt</button></div>
          </fieldset>
        </form>
      )}
    </div>
  );
}
