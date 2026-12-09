import { useEffect, useState } from "react";
import { intakeRequest } from "../api/intake";
import { staffError } from "../api/procurement";
import { formatIndiaTime } from "../campaigns/campaign";
import { formatPaise } from "../checkout/residentApi";
import { EmptyState } from "../intake/presentation";

interface Cycle {
  id: number;
  label: string;
  kind: "synthetic" | "real";
  apartment: { id: number; name: string };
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
  contribution: {
    provisional: boolean;
    missing: string[];
    per_completed_order_paise: number | null;
    captured_paise: number;
    successful_refunds_paise: number;
    net_revenue_paise: number;
    costs_paise: Record<"procurement" | "packing" | "payment" | "delivery", number | null>;
  };
  reconciliation: {
    expected_paise: number;
    booked_paise: number;
    variance_paise: number;
    unpaid_paise: number;
    unmatched_captures: number;
    unmatched_refunds: number;
    unlinked_receipt_ids: number[];
    shared_receipt_ids: number[];
    shared_settlements: number;
  };
}

const path = "staff/pilot-report/";
const rateFormat = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 1 });
const costLabels = { procurement: "Procurement accrual", packing: "Packing cost", payment: "Payment cost", delivery: "Delivery cost" };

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
  const [apartment, setApartment] = useState("");
  const [selected, setSelected] = useState("");
  const [report, setReport] = useState<PilotReport>();
  const [error, setError] = useState("");
  const apartments = new Map(cycles?.map((cycle) => [cycle.apartment.id, cycle.apartment.name]));
  const visible = cycles?.filter((cycle) => !apartment || String(cycle.apartment.id) === apartment) ?? [];
  const selectedCycle = visible.find((cycle) => String(cycle.id) === selected);

  useEffect(() => {
    let active = true;
    intakeRequest<{ cycles: Cycle[] }>(path).then((data) => {
      if (active) setCycles(data.cycles);
    }).catch((cause) => { if (active) setError(staffError(cause)); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selectedCycle) return;
    let active = true;
    const query = new URLSearchParams({
      cycle_id: String(selectedCycle.id), apartment_id: String(selectedCycle.apartment.id), kind: selectedCycle.kind,
    });
    intakeRequest<PilotReport>(path + "?" + query).then((data) => {
      if (active) setReport(data);
    }).catch((cause) => { if (active) setError(staffError(cause)); });
    return () => { active = false; };
  }, [selectedCycle]);

  return (
    <section className="intake p5-workspace intake-card panel-section" aria-labelledby="pilot-performance-title">
      <div className="panel-head">
        <h2 id="pilot-performance-title">Pilot performance</h2>
        <p className="intake-muted">Fill rate, on-time handoffs and contribution for each delivery cycle.</p>
      </div>
      {error && <p className="intake-error" role="alert">{error}</p>}
      {!cycles && !error && <p role="status">Loading cycles…</p>}
      {cycles?.length === 0 && <EmptyState title="No pilot cycles recorded.">Cycle reports appear after the first delivery window closes.</EmptyState>}
      {!!cycles?.length && (
        <div className="p5-form-pair">
          <label>Filter apartment
            <select value={apartment} onChange={(event) => {
              setApartment(event.currentTarget.value);
              setSelected("");
              setReport(undefined);
              setError("");
            }}>
              <option value="">All apartments</option>
              {[...apartments].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label>Pilot cycle
            <select value={selected} onChange={(event) => {
              setReport(undefined);
              setError("");
              setSelected(event.currentTarget.value);
            }}>
              <option value="">Select a cycle</option>
              {visible.map((cycle) => (
                <option key={cycle.id} value={cycle.id}>{cycle.label} · {cycle.apartment.name} · {cycle.kind}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {selected && !report && !error && <p role="status">Loading cycle report…</p>}
      {report && (
        <>
          <p>{report.apartment.name} · {report.label} · {report.kind} · {formatIndiaTime(report.period.starts_at)} to {formatIndiaTime(report.period.ends_at)}</p>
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
              <details>
                <summary>Revenue and cost breakdown</summary>
                <dl className="p5-totals">
                  <div><dt>Captured revenue</dt><dd>{formatPaise(report.contribution.captured_paise)}</dd></div>
                  <div><dt>Successful refunds</dt><dd>{formatPaise(report.contribution.successful_refunds_paise)}</dd></div>
                  <div><dt>Net revenue</dt><dd>{formatPaise(report.contribution.net_revenue_paise)}</dd></div>
                  {Object.entries(report.contribution.costs_paise).map(([key, paise]) => (
                    <div key={key}><dt>{costLabels[key as keyof typeof costLabels]}</dt>
                      <dd>{paise === null ? "Unavailable" : formatPaise(paise)}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              <h4>{report.reconciliation.shared_receipt_ids.length > 0
                ? "Linked receipt ledger including unallocated costs" : "Linked receipt ledger"}</h4>
              <p>Expected payables {formatPaise(report.reconciliation.expected_paise)} · Booked {formatPaise(report.reconciliation.booked_paise)}</p>
              <p>Variance {formatPaise(report.reconciliation.variance_paise)} · Unpaid {formatPaise(report.reconciliation.unpaid_paise)}</p>
              <p>{report.reconciliation.unmatched_captures} unmatched captures · {report.reconciliation.unmatched_refunds} unmatched refunds</p>
              {report.reconciliation.unlinked_receipt_ids.length > 0 && (
                <p className="p5-warning">Unlinked receipts {report.reconciliation.unlinked_receipt_ids.join(", ")}</p>
              )}
              {report.reconciliation.shared_settlements > 0 && <p className="p5-warning">Shared settlements need separate allocation.</p>}
              {report.reconciliation.shared_receipt_ids.length > 0 && (
                <p className="p5-warning">Shared receipts need allocation: {report.reconciliation.shared_receipt_ids.join(", ")}</p>
              )}
            </article>
          </div>
        </>
      )}
    </section>
  );
}
