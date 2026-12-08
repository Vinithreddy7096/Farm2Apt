import { useEffect, useState } from "react";
import { intakeRequest } from "../api/intake";
import { staffError } from "../api/procurement";
import { formatIndiaTime } from "../campaigns/campaign";
import { formatPaise } from "../checkout/residentApi";

interface Cycle {
  id: number;
  label: string;
  kind: "synthetic" | "real";
  period: { starts_at: string; ends_at: string; cutoff_at: string };
}

interface Rate {
  numerator: number;
  denominator: number;
  value: number | null;
  definition: string;
}

interface PilotReport extends Cycle {
  orders: number;
  completed_handoffs: number;
  failed_handoffs: number;
  shortage_packs: number;
  complaints: number | null;
  captured_before_cutoff: number;
  fill: Array<Rate & { pack_id: number; product: string; pack: string; pack_size: string; unit: string }>;
  on_time: Rate;
  wastage: Array<Rate & { product: string; unit: string }>;
  cancellations: Rate;
  contribution: { provisional: boolean; missing: string[]; per_completed_order_paise: number | null };
  reconciliation: {
    expected_paise: number;
    booked_paise: number;
    variance_paise: number;
    unpaid_paise: number;
    unmatched_captures: number;
    unmatched_refunds: number;
    unlinked_receipt_ids: number[];
    shared_settlements: number;
  };
}

const path = "staff/pilot-report/";
const rateFormat = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 1 });

function Metric({ label, metric }: { label: string; metric: Rate }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{metric.value === null ? "Unavailable" : rateFormat.format(metric.value)} ({metric.numerator} / {metric.denominator})</dd>
      <dd>{metric.definition}</dd>
    </div>
  );
}

export default function PilotDashboard() {
  const [cycles, setCycles] = useState<Cycle[]>();
  const [selected, setSelected] = useState("");
  const [report, setReport] = useState<PilotReport>();
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    intakeRequest<{ cycles: Cycle[] }>(path).then((data) => {
      if (active) setCycles(data.cycles);
    }).catch((cause) => { if (active) setError(staffError(cause)); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selected) return;
    let active = true;
    intakeRequest<PilotReport>(path + "?cycle_id=" + encodeURIComponent(selected)).then((data) => {
      if (active) setReport(data);
    }).catch((cause) => { if (active) setError(staffError(cause)); });
    return () => { active = false; };
  }, [selected]);

  return (
    <section className="p5-workspace">
      <h2>Pilot performance</h2>
      {error && <p role="alert">{error}</p>}
      {!cycles && !error && <p role="status">Loading cycles…</p>}
      {cycles?.length === 0 && <p>No pilot cycles recorded.</p>}
      {!!cycles?.length && (
        <label>Pilot cycle
          <select value={selected} onChange={(event) => {
            setReport(undefined);
            setError("");
            setSelected(event.currentTarget.value);
          }}>
            <option value="">Select a cycle</option>
            {cycles.map((cycle) => <option key={cycle.id} value={cycle.id}>{cycle.label} · {cycle.kind}</option>)}
          </select>
        </label>
      )}
      {selected && !report && !error && <p role="status">Loading cycle report…</p>}
      {report && (
        <>
          <p>{report.label} · {report.kind} · {formatIndiaTime(report.period.starts_at)} to {formatIndiaTime(report.period.ends_at)}</p>
          <p>Cutoff {formatIndiaTime(report.period.cutoff_at)} · {report.captured_before_cutoff} captures before cutoff</p>
          <div className="p5-cards">
            <article className="p5-card">
              <h3>Buying and delivery</h3>
              <p>{report.orders} orders · {report.completed_handoffs} delivered · {report.failed_handoffs} failed handoffs</p>
              <p>{report.shortage_packs} short packs · {report.complaints ?? "Unavailable"} complaints</p>
              <dl className="p5-totals">
                <Metric label="On-time handoffs" metric={report.on_time} />
                <Metric label="Cancellation" metric={report.cancellations} />
              </dl>
              <details><summary>Fill and wastage by product</summary>
                <dl className="p5-totals">
                  {report.fill.map((entry) => <Metric key={entry.pack_id + ":" + entry.pack_size}
                    label={entry.pack + " · " + entry.pack_size + " " + entry.unit} metric={entry} />)}
                  {report.wastage.map((entry) => <Metric key={entry.product + ":" + entry.unit}
                    label={entry.product + " wastage · " + entry.unit} metric={entry} />)}
                </dl>
              </details>
            </article>
            <article className="p5-card">
              <h3>Contribution and reconciliation</h3>
              <p>Contribution per completed order {report.contribution.per_completed_order_paise === null
                ? "unavailable" : formatPaise(report.contribution.per_completed_order_paise)}</p>
              {report.contribution.provisional && (
                <p className="p5-warning">Provisional{report.contribution.missing.length
                  ? " · Missing costs: " + report.contribution.missing.join(", ") : " · Open reconciliation items"}</p>
              )}
              <p>Expected payables {formatPaise(report.reconciliation.expected_paise)} · Booked {formatPaise(report.reconciliation.booked_paise)}</p>
              <p>Variance {formatPaise(report.reconciliation.variance_paise)} · Unpaid {formatPaise(report.reconciliation.unpaid_paise)}</p>
              <p>{report.reconciliation.unmatched_captures} unmatched captures · {report.reconciliation.unmatched_refunds} unmatched refunds</p>
              {report.reconciliation.unlinked_receipt_ids.length > 0 && (
                <p className="p5-warning">Unlinked receipts {report.reconciliation.unlinked_receipt_ids.join(", ")}</p>
              )}
              {report.reconciliation.shared_settlements > 0 && <p className="p5-warning">Shared settlements need separate allocation.</p>}
            </article>
          </div>
        </>
      )}
    </section>
  );
}
