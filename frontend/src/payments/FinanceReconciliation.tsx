import { useCallback, useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, writeStaff } from "../api/procurement";
import { formatIndiaTime } from "../campaigns/campaign";
import { formatPaise } from "../checkout/residentApi";
import useOnline from "../checkout/useOnline";
import { paymentLabel, refundLabel, type Payment, type Refund } from "./payment";

interface FinanceEntry {
  order_id: number;
  apartment_name: string;
  expected_paise: number;
  captured_paise: number;
  gateway_captured_paise: number;
  expected_refund_paise: number;
  refunded_paise: number;
  gateway_refunded_paise: number;
  payment: Payment;
  refunds: Array<Refund & { resolved_by_id: number | null; last_error: string }>;
}

interface ReconciliationException {
  id: number;
  event_id: string;
  order_id: number | null;
  reason: string;
  observed_at: string;
  resolved_at: string | null;
  resolution_reason: string;
  resolved_by_id: number | null;
}

interface Totals {
  gateway_captured_paise: number;
  refunded_paise: number;
  outstanding_refund_paise: number;
  open_exceptions: number;
}

interface Report {
  totals: Totals;
  payments: FinanceEntry[];
  next_before: number | null;
  exceptions: ReconciliationException[];
}

const path = "staff/reconciliation/";

// Totals come from Django so they cover every payment, not just the loaded pages.
function ReconciliationSummary({ totals }: { totals: Totals }) {
  return (
    <dl className="p5-summary">
      <div className="p5-card"><dt>Simulator captures</dt><dd>{formatPaise(totals.gateway_captured_paise)}</dd></div>
      <div className="p5-card"><dt>Confirmed refunds</dt><dd>{formatPaise(totals.refunded_paise)}</dd></div>
      <div className="p5-card"><dt>Outstanding refunds</dt><dd>{formatPaise(totals.outstanding_refund_paise)}</dd></div>
      <div className="p5-card"><dt>Open payment exceptions</dt><dd>{totals.open_exceptions}</dd></div>
    </dl>
  );
}

function ResolutionForm({ name, busy, resolve }: { name: string; busy: boolean; resolve: (reason: string) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason")).trim();
    if (reason) resolve(reason);
  }
  return (
    <form onSubmit={submit}>
      <label>Resolution reason {name}<input name="reason" maxLength={500} required disabled={busy} /></label>
      <button type="submit" disabled={busy}>Record resolution</button>
    </form>
  );
}

export default function FinanceReconciliation({ heading: Heading }: { heading: "h1" | "h2" }) {
  const online = useOnline();
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setError("");
    try {
      setReport(await intakeRequest<Report>(path));
    } catch (cause) {
      setError(staffError(cause));
    }
  }, []);

  useEffect(() => { if (online) void refresh(); }, [online, refresh]);

  async function loadOlder() {
    if (!report?.next_before) return;
    setBusy(true);
    setError("");
    try {
      const older = await intakeRequest<Report>(path + "?before=" + report.next_before);
      setReport({ ...older, payments: [...report.payments, ...older.payments] });
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function resolve(resource: string, reason: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await writeStaff(path + resource + "/resolve/", { reason });
      setNotice("Resolution recorded.");
      await refresh();
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="intake p5-workspace" aria-label="Finance reconciliation">
      <div className="p5-title">
        <div><Heading>Finance and analytics</Heading><p>Simulated payment reconciliation</p></div>
        <button type="button" className="staff-outline" disabled={!online || busy} onClick={() => void refresh()}>Refresh reconciliation</button>
      </div>
      {!online && <p role="status">You’re offline. Reconnect to check reconciliation.</p>}
      {error && <p className="intake-error" role="alert">{error}</p>}
      {notice && <p className="intake-success" role="status">{notice}</p>}
      {!report && !error && online && <p role="status">Loading payment records…</p>}
      {report && <ReconciliationSummary totals={report.totals} />}
      {report && (
        <div className="p5-split p5-finance">
          <section className="intake-group" aria-label="Payments">
            <h2>Payments</h2>
            {report.payments.length === 0 && <p>No simulated payments recorded.</p>}
            {report.payments.map((entry) => (
                <article className="intake-card" key={entry.order_id}>
                  <div className="p5-card-heading">
                    <h3>Order #{entry.order_id} · {entry.apartment_name}</h3>
                    <span className="intake-status">{paymentLabel[entry.payment.status]}</span>
                  </div>
                  <dl className="p5-totals">
                    <div><dt>Expected capture</dt><dd>{formatPaise(entry.expected_paise)}</dd></div>
                    <div><dt>Confirmed capture</dt><dd>{formatPaise(entry.captured_paise)}</dd></div>
                    <div><dt>Simulator capture</dt><dd>{formatPaise(entry.gateway_captured_paise)}</dd></div>
                    <div><dt>Expected refunds</dt><dd>{formatPaise(entry.expected_refund_paise)}</dd></div>
                    <div><dt>Confirmed refunds</dt><dd>{formatPaise(entry.refunded_paise)}</dd></div>
                    <div><dt>Simulator refunds</dt><dd>{formatPaise(entry.gateway_refunded_paise)}</dd></div>
                    {entry.payment.provider_payment_id && <div><dt>Payment reference</dt><dd>{entry.payment.provider_payment_id}</dd></div>}
                  </dl>
                  {entry.captured_paise !== entry.gateway_captured_paise && <p className="p5-warning">Capture confirmation differs from simulator.</p>}
                  {entry.refunded_paise !== entry.gateway_refunded_paise && <p className="p5-warning">Refund confirmation differs from simulator.</p>}
                  {entry.refunds.length > 0 && (
                    <ul className="p5-rows">
                      {entry.refunds.map((refund) => (
                        <li key={refund.id}>
                          <div className="p5-card-heading"><strong>{refundLabel[refund.status]}</strong><strong>{formatPaise(refund.amount_paise)}</strong></div>
                          <p>{refund.reason}</p>
                          {refund.last_error && <p className="p5-warning">{refund.last_error}</p>}
                          {refund.provider_refund_id && <p className="intake-muted">{refund.provider_refund_id}</p>}
                          {refund.resolved_at && <p>Resolved {formatIndiaTime(refund.resolved_at)} by staff #{refund.resolved_by_id} · {refund.resolution_reason}</p>}
                          {refund.status === "exception" && (
                            <ResolutionForm name={"for refund " + refund.id} busy={busy || !online}
                              resolve={(reason) => void resolve("refunds/" + refund.id, reason)} />
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
            ))}
            {report.next_before !== null && (
              <button type="button" className="staff-outline" disabled={!online || busy} onClick={() => void loadOlder()}>Load older payments</button>
            )}
          </section>
          <section className="intake-group" aria-label="Reconciliation exceptions">
            <h2>Reconciliation exceptions</h2>
            {!report.exceptions.length && <p>No mismatches reported.</p>}
            {report.exceptions.map((exception) => (
              <article className="intake-card" key={exception.id}>
                <h3>{exception.order_id ? "Order #" + exception.order_id : "Unmatched payment event"}</h3>
                <p>{exception.reason}</p>
                <p className="intake-muted">{exception.event_id} · {formatIndiaTime(exception.observed_at)}</p>
                {exception.resolved_at ? <p>Resolved {formatIndiaTime(exception.resolved_at)} by staff #{exception.resolved_by_id} · {exception.resolution_reason}</p> : (
                  <ResolutionForm name={"for exception " + exception.id} busy={busy || !online}
                    resolve={(reason) => void resolve("events/" + exception.id, reason)} />
                )}
              </article>
            ))}
          </section>
        </div>
      )}
    </section>
  );
}
