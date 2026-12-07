import { useRef, useState, type FormEvent } from "react";
import { staffError, writeStaff, type Lot, type Receipt } from "../api/procurement";

export default function LotCard({ receipt, unit, busy, setSaving, onDecision }: {
  receipt: Receipt; unit: string; busy: boolean; setSaving: (saving: boolean) => void;
  onDecision: () => Promise<void>;
}) {
  const { lot } = receipt;
  const [showDecision, setShowDecision] = useState(false);
  const [error, setError] = useState("");
  const key = useRef("");

  async function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (!key.current) key.current = crypto.randomUUID();
    setSaving(true);
    setError("");
    try {
      await writeStaff<Lot>(`staff/stock-lots/${lot.id}/quarantine/`, {
        request_key: key.current, action: fields.get("action"),
        quantity: fields.get("quantity"), reason: fields.get("reason"),
      });
      await onDecision();
      setShowDecision(false);
      key.current = "";
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="intake-card intake-row lot-card" aria-label={lot.code}>
      <div className="intake-heading">
        <h3><span className="lot-label">Lot</span> <span className="lot-code">{lot.code}</span></h3>
        {lot.restricted_at && <span className="intake-status intake-status--suspended">Restricted for recall</span>}
      </div>
      <p className="intake-muted">Received {receipt.accepted} accepted · {receipt.rejected} rejected · {receipt.quarantined} quarantined ({unit})</p>
      <div className="lot-pills">
        <p className="lot-pill"><strong>{lot.available} {unit}</strong> available</p>
        <p className={`lot-pill${Number(lot.held) > 0 ? " lot-pill--held" : ""}`}><strong>{lot.held} {unit}</strong> held</p>
      </div>
      {receipt.rejected_reason && <p>Rejection reason · {receipt.rejected_reason}</p>}
      {receipt.quarantine_reason && <p>Quarantine reason · {receipt.quarantine_reason}</p>}
      {Number(lot.held) > 0 && (showDecision ? (
        <form onSubmit={decide}>
          <fieldset className="intake-fields" disabled={busy}>
            <label htmlFor={`decision-${lot.id}`}>Quarantine decision</label>
            <select name="action" id={`decision-${lot.id}`}>
              <option value="release">Release to accepted stock</option>
              <option value="reject">Reject held stock</option>
            </select>
            <label>Quantity to resolve<input name="quantity" type="number" min="0.001" step="0.001" max={lot.held} required /></label>
            <label>Disposition reason<textarea name="reason" rows={2} maxLength={500} required /></label>
            {error && <p role="alert" className="intake-error">{error}</p>}
            <div className="intake-actions">
              <button type="submit">Record decision</button>
              <button type="button" className="intake-outline" onClick={() => setShowDecision(false)}>Cancel</button>
            </div>
          </fieldset>
        </form>
      ) : <button type="button" className="intake-outline" disabled={busy} onClick={() => setShowDecision(true)}>Resolve quarantine</button>)}
    </article>
  );
}
