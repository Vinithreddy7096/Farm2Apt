import { useCallback, useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, writeStaff } from "../api/procurement";
import { formatIndiaTime } from "../campaigns/campaign";
import { formatPaise } from "../checkout/residentApi";
import useOnline from "../checkout/useOnline";
import { EmptyState, Metric, PageHead } from "../intake/presentation";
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
    <div className="metrics" role="group" aria-label="Reconciliation totals">
      <Metric label="Simulator captures" value={formatPaise(totals.gateway_captured_paise)} note="Captured by the payment simulator" tone="accent" />
      <Metric label="Confirmed refunds" value={formatPaise(totals.refunded_paise)} note="Refunds confirmed by the gateway" />
      <Metric label="Outstanding refunds" value={formatPaise(totals.outstanding_refund_paise)} note="Awaiting gateway confirmation"
        tone={totals.outstanding_refund_paise > 0 ? "warn" : undefined} />
      <Metric label="Open payment exceptions" value={totals.open_exceptions} note="Need a resolution reason"
        tone={totals.open_exceptions > 0 ? "danger" : undefined} />
    </div>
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
      <PageHead heading={Heading} eyebrow="Finance" title="Finance and analytics" actions={
        <button type="button" className="staff-outline" disabled={!online || busy} onClick={() => void refresh()}>Refresh reconciliation</button>
      }>Reconcile simulated payments and refunds, approve farmer settlements and review pilot performance.</PageHead>
      {!online && <p role="status">You’re offline. Reconnect to check reconciliation.</p>}
      {error && <p className="intake-error" role="alert">{error}</p>}
      {notice && <p className="intake-success" role="status">{notice}</p>}
      {!report && !error && online && <p role="status">Loading payment records…</p>}
      {report && <ReconciliationSummary totals={report.totals} />}
      {report && (
        <div className="p5-split p5-finance">
          <section className="intake-card intake-group" aria-label="Payments">
            <div className="panel-head panel-head--split">
              <h2>Payments</h2>
              <span className="count-pill">{report.payments.length} loaded</span>
            </div>
            {report.payments.length === 0 && <EmptyState title="No simulated payments recorded.">Payments appear here once residents check out.</EmptyState>}
            {report.payments.map((entry) => (
                <article className="p5-card" key={entry.order_id}>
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
          <section className="intake-card intake-group" aria-label="Reconciliation exceptions">
            <div className="panel-head panel-head--split">
              <h2>Reconciliation exceptions</h2>
              {report.totals.open_exceptions > 0 && <span className="intake-status intake-status--suspended">{report.totals.open_exceptions} open</span>}
            </div>
            {!report.exceptions.length && <EmptyState title="No mismatches reported.">Gateway events that don’t match an order land here.</EmptyState>}
            {report.exceptions.map((exception) => (
              <article className="p5-card" key={exception.id}>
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
