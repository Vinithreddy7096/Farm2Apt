import { useEffect, useRef, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { formatRate, staffError, writeStaff } from "../api/procurement";

const dispositions = {
  investigating: "Investigating",
  finance: "Escalated to Finance",
  warehouse: "Escalated to warehouse",
  resolved: "Resolved",
};

interface SupportEvent {
  id: number;
  reason: string;
  disposition: keyof typeof dispositions;
}

interface Trace {
  lots: Array<{
    order_line_id: number;
    lot_code: string;
    ordered: number;
    packed: number | null;
    return_state: string | null;
  }>;
  fulfillment: { state: string; proof: string; audit: Array<{ id: number; action: string }> } | null;
  payments: Array<{
    id: number;
    status: string;
    events: Array<{ id: number; status: string }>;
    refunds: Array<{ id: number; status: string; amount_paise: number }>;
  }>;
  support_events: SupportEvent[];
}

export default function OrderSupport({ orderId }: { orderId: number }) {
  const path = "staff/resident-orders/" + orderId + "/support/";
  const [trace, setTrace] = useState<Trace>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [load, setLoad] = useState(0);
  const pending = useRef<{ key: string; fingerprint: string }>(undefined);

  useEffect(() => {
    const controller = { active: true };
    intakeRequest<Trace>(path).then((data) => {
      if (controller.active) setTrace(data);
    }).catch((cause) => {
      if (controller.active) setError(staffError(cause));
    });
    return () => { controller.active = false; };
  }, [path, load]);

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const body = { disposition: String(fields.get("disposition")), reason: String(fields.get("reason")).trim() };
    const fingerprint = JSON.stringify(body);
    if (!pending.current || pending.current.fingerprint !== fingerprint) {
      pending.current = { key: crypto.randomUUID(), fingerprint };
    }
    setError("");
    setBusy(true);
    try {
      const entry = await writeStaff<SupportEvent>(path, { ...body, request_key: pending.current.key });
      setTrace((current) => current && ({
        ...current, support_events: [...current.support_events.filter((row) => row.id !== entry.id), entry],
      }));
      pending.current = undefined;
      form.reset();
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label={"Support trace for order #" + orderId} className="p5-payment">
      {error && <p role="alert">{error}</p>}
      {!trace && (error
        ? <button type="button" onClick={() => { setError(""); setLoad((value) => value + 1); }}>Retry trace</button>
        : <p role="status">Loading support trace…</p>)}
      {trace && <>
        <h4>Lots and handoff</h4>
        {trace.lots.length ? <ul className="p5-rows">
          {trace.lots.map((lot) => <li key={lot.order_line_id}>
            {lot.lot_code} · {lot.ordered} ordered · {lot.packed ?? "Not packed"}
            {lot.packed !== null && " packed"}{lot.return_state && " · Return " + lot.return_state}
          </li>)}
        </ul> : <p>No lots linked.</p>}
        {trace.fulfillment ? <>
          <p>Handoff status {trace.fulfillment.state}</p>
          {trace.fulfillment.proof && <p>{trace.fulfillment.proof}</p>}
          <ul className="p5-rows">
            {trace.fulfillment.audit.map((entry) => <li key={entry.id}>Audit #{entry.id} · {entry.action}</li>)}
          </ul>
        </> : <p>No handoff recorded.</p>}
        <h4>Payments and refunds</h4>
        {trace.payments.length === 0 && <p>No payment recorded.</p>}
        {trace.payments.map((payment) => <div key={payment.id}>
          <p>Payment #{payment.id} · {payment.status}</p>
          <ul className="p5-rows">
            {payment.events.map((entry) => <li key={"e" + entry.id}>Event #{entry.id} · {entry.status}</li>)}
            {payment.refunds.map((refund) => <li key={"r" + refund.id}>Refund #{refund.id} · {refund.status} · {formatRate(refund.amount_paise)}</li>)}
          </ul>
        </div>)}
        <h4>Support history</h4>
        {trace.support_events.length ? <ul className="p5-rows">
          {trace.support_events.map((entry) => <li key={entry.id}>{dispositions[entry.disposition]} · {entry.reason}</li>)}
        </ul> : <p>No dispositions recorded.</p>}
        <form className="p5-form-pair" onSubmit={(event) => void record(event)}>
          <label>Disposition<select name="disposition" disabled={busy}>
            {Object.entries(dispositions).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select></label>
          <label>Support reason<input name="reason" maxLength={500} required disabled={busy} /></label>
          <button type="submit" disabled={busy}>Record disposition</button>
        </form>
      </>}
    </section>
  );
}
