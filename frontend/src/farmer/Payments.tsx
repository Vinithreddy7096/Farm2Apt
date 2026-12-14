import { useState, type ReactElement } from "react";
import { dateOnly, money, poNumber, qty, rate, value, when, type Application, type FarmerOrder, type FarmerSettlement, type PayoutAccount, type Ticket } from "./api";
import { DisputeForm } from "./Orders";
import { Link } from "./router";
import { paths, useResource } from "./store";
import { Card, Chip, Empty, ErrorLine, Facts, Icon, Kpi, Loading, Notice, Page, Tabs, type Tone } from "./ui";

const statusLabel: Record<FarmerSettlement["status"], [string, Tone]> = {
  draft: ["Being calculated", "warning"], approved: ["Approved · payout queued", "info"], paid: ["Credited", "success"],
};

function useSettlements() {
  return useResource<FarmerSettlement[]>(paths.settlements);
}

function lastMonths(count: number) {
  const now = new Date();
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (count - 1 - index), 1);
    return { key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`, label: date.toLocaleDateString("en-IN", { month: "short" }), long: date.toLocaleDateString("en-IN", { month: "long", year: "numeric" }) };
  });
}

/** Monthly paid settlements: one series, so one brand colour and no legend; the table carries the same numbers. */
function MonthlyEarnings({ rows }: { rows: FarmerSettlement[] }) {
  const [hover, setHover] = useState<number>();
  const [table, setTable] = useState(false);
  const months = lastMonths(6).map((month) => ({
    ...month,
    paise: rows.filter((row) => row.status === "paid" && row.paid_at?.startsWith(month.key)).reduce((sum, row) => sum + row.total_paise, 0),
  }));
  const max = Math.max(...months.map((month) => month.paise), 1);
  const peak = months.findIndex((month) => month.paise === max && max > 1);
  return (
    <Card label="Monthly earnings">
      <div className="fm-card-head">
        <div><h2>Monthly earnings</h2><p className="fm-muted">Payouts credited, last 6 months</p></div>
        <button type="button" className="fm-button fm-button--ghost" aria-pressed={table} onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</button>
      </div>
      {table ? (
        <table className="fm-table">
          <thead><tr><th scope="col">Month</th><th scope="col" className="fm-num">Credited</th></tr></thead>
          <tbody>{months.map((month) => <tr key={month.key}><th scope="row">{month.long}</th><td className="fm-num">{money(month.paise)}</td></tr>)}</tbody>
        </table>
      ) : (
        <div className="fm-chart" role="img" aria-label={"Payouts credited by month: " + months.map((month) => `${month.long} ${money(month.paise)}`).join(", ")}>
          {months.map((month, index) => (
            <div key={month.key} className="fm-chart-col" onPointerEnter={() => setHover(index)} onPointerLeave={() => setHover(undefined)}>
              {(hover === index || (hover === undefined && index === peak)) && (
                <span className={"fm-chart-tip" + (hover === index ? " is-hover" : "")}>{hover === index ? `${month.long} · ` : ""}{money(month.paise)}</span>
              )}
              <span className="fm-chart-track">
                <span className="fm-chart-bar" style={{ height: `${month.paise ? Math.max(month.paise / max * 100, 3) : 0}%` }} />
              </span>
              <span className="fm-chart-label">{month.label}</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function Earnings() {
  const { data, error, retry } = useSettlements();
  const accounts = useResource<PayoutAccount[]>(paths.accounts);
  const primary = accounts.data?.find((account) => account.is_primary);
  const rows = data ?? [];
  const pending = rows.filter((row) => row.status !== "paid");
  const paid = rows.filter((row) => row.status === "paid");
  const total = (list: FarmerSettlement[]) => list.reduce((sum, row) => sum + row.total_paise, 0);
  return (
    <Page title="Earnings & payouts" lede="Direct-to-bank settlements for produce accepted at the hub." wide
      actions={primary && <Chip tone={primary.status === "verified" ? "success" : "warning"} icon="bank">{primary.bank_name} {primary.account_number}{primary.status === "verified" ? " · verified" : " · pending check"}</Chip>}>
      <ErrorLine text={error} retry={() => void retry()} />
      {!data && !error && <Loading what="your earnings" />}
      {data && (
        <>
          <div className="fm-kpis fm-kpis--3">
            <Kpi label="Total earnings" icon="banknote" tone="brand" value={money(total(rows))} note={`${rows.length} settlement${rows.length === 1 ? "" : "s"}`} />
            <Kpi label="Pending settlement" icon="clock" tone="warn" value={money(total(pending))} note={`${pending.length} batch${pending.length === 1 ? "" : "es"} in progress`} to="payments/settlements" />
            <Kpi label="Completed payouts" icon="checkCircle" tone="accent" value={money(total(paid))} note={`${paid.length} credited to your bank`} to="payments/settlements" />
          </div>
          <MonthlyEarnings rows={rows} />
          <Card label="Quick links">
            <h2>Quick links</h2>
            <ul className="fm-links">
              <li><Link to="payments/settlements"><Icon name="clock" /><span><strong>Pending settlements</strong><span className="fm-muted">{money(total(pending))} · {pending.length} batches</span></span><Icon name="chevron" /></Link></li>
              <li><Link to="payments/settlements#completed"><Icon name="checkCircle" /><span><strong>Completed payouts</strong><span className="fm-muted">{money(total(paid))} · receipts</span></span><Icon name="chevron" /></Link></li>
              <li><Link to="account/bank"><Icon name="bank" /><span><strong>Bank account</strong><span className="fm-muted">{primary ? `${primary.bank_name} ${primary.account_number} · primary` : "Add a payout account"}</span></span><Icon name="chevron" /></Link></li>
            </ul>
          </Card>
        </>
      )}
    </Page>
  );
}

function exportStatement(rows: FarmerSettlement[]) {
  const header = ["Settlement", "Purchase order", "Product", "Status", "Amount (INR)", "Approved", "Paid", "Payout reference", "Paid to"];
  const lines = rows.map((row) => [
    row.id, poNumber(row.order_id), row.product, row.status, (row.total_paise / 100).toFixed(2),
    row.approved_at ?? "", row.paid_at ?? "", row.payout_reference ?? "", row.paid_to,
  ]);
  const csv = [header, ...lines].map((line) => line.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = "farm2apartment-settlements.csv";
  link.click();
  URL.revokeObjectURL(link.href);
}

export function Settlements() {
  const { data, error, retry } = useSettlements();
  const [tab, setTab] = useState<"pending" | "completed">(window.location.hash === "#completed" ? "completed" : "pending");
  const rows = data ?? [];
  const pending = rows.filter((row) => row.status !== "paid");
  const completed = rows.filter((row) => row.status === "paid");
  const shown = tab === "pending" ? pending : completed;
  return (
    <Page title="Settlements" lede="Track quality-checked purchase orders and bank payouts." back={{ to: "payments", label: "Payments" }} wide
      actions={rows.length > 0 && <button type="button" className="fm-button fm-button--outline" onClick={() => exportStatement(rows)}><Icon name="download" size={18} />Export statement</button>}>
      <ErrorLine text={error} retry={() => void retry()} />
      {!data && !error && <Loading what="settlements" />}
      <div className="fm-kpis fm-kpis--3">
        <div className="fm-kpi"><span className="fm-kpi-label">Pending payouts</span><span className="fm-kpi-value">{money(pending.reduce((sum, row) => sum + row.total_paise, 0))}</span><span className="fm-kpi-note">Across {pending.length} POs</span></div>
        <div className="fm-kpi"><span className="fm-kpi-label">Credited</span><span className="fm-kpi-value">{money(completed.reduce((sum, row) => sum + row.total_paise, 0))}</span><span className="fm-kpi-note">{completed.length} payouts</span></div>
        <div className="fm-kpi"><span className="fm-kpi-label">Next payout</span><span className="fm-kpi-value fm-kpi-value--sm">{pending.some((row) => row.status === "approved") ? "Approved, queued" : pending.length ? "Being calculated" : "Nothing pending"}</span></div>
      </div>
      <Tabs label="Settlement status" value={tab} onChange={setTab} options={[
        { value: "pending", label: "Pending", count: pending.length }, { value: "completed", label: "Completed", count: completed.length },
      ]} />
      {data && shown.length === 0 && <Empty title={tab === "pending" ? "No pending payouts" : "No payouts yet"} icon="banknote">Settlements appear once the hub accepts your produce.</Empty>}
      <div className="fm-card-grid">
        {shown.map((row) => {
          const [label, tone] = statusLabel[row.status];
          return (
            <Card key={row.id} label={`Settlement for ${poNumber(row.order_id)}`} className="fm-po">
              <div className="fm-po-head"><div><p className="fm-eyebrow">{poNumber(row.order_id)}</p><p className="fm-strong">{row.product}</p></div><Chip tone={tone}>{label}</Chip></div>
              <strong className="fm-price fm-price--lg">{money(row.total_paise)}</strong>
              <p className="fm-muted">{row.status === "paid" ? `Net paid${row.paid_at ? ` · ${dateOnly(row.paid_at)}` : ""}` : "Net payable"}</p>
              {row.payout_reference && <p className="fm-muted">Payout reference {row.payout_reference}</p>}
              {row.paid_to && <p className="fm-muted">Credited to {row.paid_to}</p>}
              <div className="fm-actions fm-actions--split">
                <Link className="fm-button fm-button--outline" to={`payments/${row.id}`}><Icon name="file" size={16} />{row.status === "paid" ? "Receipt" : "Details"}</Link>
                <Link className="fm-button fm-button--ghost" to={`payments/${row.id}/breakdown`}>Breakdown</Link>
              </div>
            </Card>
          );
        })}
      </div>
    </Page>
  );
}

function SettlementGate({ id, children }: { id: number; children: (row: FarmerSettlement) => ReactElement }) {
  const { data, error, retry } = useSettlements();
  if (!data) return error ? <ErrorLine text={error} retry={() => void retry()} /> : <Loading what="this settlement" />;
  const row = data.find((entry) => entry.id === id);
  if (!row) return <Page title="Settlement not found" back={{ to: "payments", label: "Payments" }}><Empty title="This settlement is not in your list." /></Page>;
  return children(row);
}

function accepted(row: FarmerSettlement) {
  return row.lines.reduce((sum, line) => sum + Number(line.quantity), 0);
}

export function SettlementReceipt({ id, application }: { id: number; application: Application }) {
  const [copied, setCopied] = useState(false);
  return (
    <SettlementGate id={id}>{(row) => {
      const weight = accepted(row);
      const adjustments = row.adjustments.reduce((sum, entry) => sum + entry.amount_paise, 0);
      async function share() {
        const text = `Farm2Apartment payment ${row.payout_reference ?? ""}: ${money(row.total_paise, true)} for ${poNumber(row.order_id)} (${row.product}).`;
        if (navigator.share) await navigator.share({ title: "Payment receipt", text }).catch(() => undefined);
        else { await navigator.clipboard?.writeText(text); setCopied(true); }
      }
      return (
        <Page title={row.status === "paid" ? "Payment receipt" : "Settlement details"} eyebrow={`Settlement #${row.id}`} back={{ to: "payments/settlements", label: "Settlements" }}
          actions={<Chip tone={statusLabel[row.status][1]} icon={row.status === "paid" ? "checkCircle" : undefined}>{row.status === "paid" ? "Payment settled" : statusLabel[row.status][0]}</Chip>}>
          <Card className="fm-receipt" label="Receipt">
            <p className="fm-eyebrow">Purchase invoice & direct bank settlement</p>
            <span className="fm-kpi-label">{row.status === "paid" ? "Net amount paid" : "Net amount payable"}</span>
            <strong className="fm-value-amount fm-value-amount--ink">{money(row.total_paise, true)}</strong>
            <div className="fm-grid-2">
              <div><p className="fm-kpi-label">Buyer</p><p className="fm-strong">Farm2Apartment</p><p className="fm-muted">Procurement & supply chain</p></div>
              <div><p className="fm-kpi-label">Seller</p><p className="fm-strong">{application.full_name || "Farmer partner"}</p><p className="fm-muted">{[application.village, application.district].filter(Boolean).join(", ")}</p></div>
            </div>
            <h2>Itemised produce</h2>
            <table className="fm-table">
              <thead><tr><th scope="col">Item</th><th scope="col" className="fm-num">Amount</th></tr></thead>
              <tbody>
                {row.lines.map((line) => (
                  <tr key={line.id}><th scope="row">{row.product} · {qty(line.quantity, row.unit)} @ {rate(line.rate_paise, row.unit)}<span className="fm-muted"> · receipt #{line.receipt_id}{line.acceptance !== "receipt" ? ", released after inspection" : ""}</span></th><td className="fm-num">{money(line.amount_paise, true)}</td></tr>
                ))}
                {row.adjustments.map((entry, index) => <tr key={index}><th scope="row">Adjustment · {entry.reason}</th><td className="fm-num">{money(entry.amount_paise, true)}</td></tr>)}
                <tr><th scope="row">Commission</th><td className="fm-num">{money(0, true)}</td></tr>
              </tbody>
              <tfoot><tr><th scope="row">Net {row.status === "paid" ? "paid" : "payable"}{row.paid_to ? ` to ${row.paid_to}` : ""}</th><td className="fm-num">{money(row.total_paise, true)}</td></tr></tfoot>
            </table>
            <Facts rows={[
              ["Purchase order", poNumber(row.order_id)],
              ["Accepted weight", qty(weight, row.unit)],
              ...(adjustments ? [["Adjustments", money(adjustments, true)] as [string, string]] : []),
              ...(row.paid_at ? [["Paid on", when(row.paid_at)] as [string, string]] : []),
              ...(row.payout_reference ? [["Payout reference (UTR)", <span key="ref">{row.payout_reference} <button type="button" className="fm-icon-button" aria-label="Copy payout reference" onClick={() => { void navigator.clipboard?.writeText(row.payout_reference!); setCopied(true); }}><Icon name="copy" size={14} /></button></span>] as [string, ReactElement]] : []),
            ]} />
            {copied && <p className="fm-success-line" role="status"><Icon name="check" size={16} />Copied</p>}
          </Card>
          <div className="fm-actions fm-actions--split fm-noprint">
            <button type="button" className="fm-button fm-button--primary" onClick={() => window.print()}><Icon name="printer" size={18} />Print or save PDF</button>
            <button type="button" className="fm-button fm-button--outline" onClick={() => void share()}><Icon name="share" size={18} />Share</button>
          </div>
          <div className="fm-actions fm-actions--split fm-noprint">
            <Link className="fm-link" to={`payments/${row.id}/breakdown`}>How this amount was calculated <Icon name="forward" size={16} /></Link>
            <Link className="fm-link" to={`payments/${row.id}/dispute`}>Report a problem</Link>
          </div>
        </Page>
      );
    }}</SettlementGate>
  );
}

export function SettlementBreakdown({ id }: { id: number }) {
  const orders = useResource<FarmerOrder[]>(paths.orders);
  return (
    <SettlementGate id={id}>{(row) => {
      const order = orders.data?.find((entry) => entry.id === row.order_id);
      const ordered = Number(row.order_quantity);
      const weight = accepted(row);
      const original = value(ordered, row.rate_paise);
      const delivered = order ? Number(order.received_quantity) : weight;
      const rejected = order ? Number(order.quality.rejected) : 0;
      const short = Math.max(ordered - delivered, 0);
      const difference = row.total_paise - original;
      return (
        <Page title="Payment breakdown" eyebrow={`${poNumber(row.order_id)} · final payable amount`} back={{ to: `payments/${row.id}`, label: "Settlement" }}>
          <Card tone="brand" className="fm-value" label="Final payable amount">
            <span className="fm-kpi-label">{difference < 0 ? "Adjustment applied" : "Final payable amount"}</span>
            <strong className="fm-value-amount">{money(row.total_paise)}</strong>
            <span>Order value {money(original)}{difference !== 0 && ` · ${difference < 0 ? "net deduction" : "net addition"} ${money(Math.abs(difference))} (${(difference / original * 100).toFixed(1)}%)`}</span>
          </Card>
          <Card label="Transparent breakdown">
            <h2>Step-by-step calculation</h2>
            <table className="fm-table">
              <tbody>
                <tr><th scope="row">Purchase order value<span className="fm-muted"> · {qty(ordered, row.unit)} @ {rate(row.rate_paise, row.unit)}</span></th><td className="fm-num">{money(original)}</td></tr>
                {short > 0 && <tr><th scope="row">Not delivered or weighed short<span className="fm-muted"> · {qty(short, row.unit)}</span></th><td className="fm-num">−{money(value(short, row.rate_paise))}</td></tr>}
                {rejected > 0 && <tr><th scope="row">Rejected at hub QC<span className="fm-muted"> · {qty(rejected, row.unit)}</span></th><td className="fm-num">−{money(value(rejected, row.rate_paise))}</td></tr>}
                {Math.abs(delivered - rejected - weight) > 0.0005 && <tr><th scope="row">Held or pending inspection<span className="fm-muted"> · {qty(delivered - rejected - weight, row.unit)}</span></th><td className="fm-num">−{money(value(delivered - rejected - weight, row.rate_paise))}</td></tr>}
                {row.adjustments.map((entry, index) => <tr key={index}><th scope="row">Finance adjustment<span className="fm-muted"> · {entry.reason}</span></th><td className="fm-num">{money(entry.amount_paise)}</td></tr>)}
              </tbody>
              <tfoot><tr><th scope="row">Final payable<span className="fm-muted"> · {qty(weight, row.unit)} accepted @ {rate(row.rate_paise, row.unit)}</span></th><td className="fm-num">{money(row.total_paise)}</td></tr></tfoot>
            </table>
            {order && <Link className="fm-link" to={`orders/${order.id}/quality`}>QC inspection results <Icon name="forward" size={16} /></Link>}
          </Card>
          <Notice tone="info" title="Something looks wrong?" action={<Link className="fm-button fm-button--outline" to={`payments/${row.id}/dispute`}>Raise settlement dispute</Link>}>
            Raise a dispute soon after the hub weigh-in so the team can still check the lot and photos.
          </Notice>
        </Page>
      );
    }}</SettlementGate>
  );
}

const settlementReasons = [
  { key: "missing", label: "Missing payment", note: "Amount not credited to my bank", category: "missing_payment" },
  { key: "weight", label: "Incorrect weight deduction", note: "Net weight billed does not match", category: "weight_dispute" },
  { key: "rate", label: "Wrong rate applied", note: "Price per kg differs from the purchase order", category: "rate_dispute" },
] as const;

export function SettlementDispute({ id }: { id: number }) {
  const [done, setDone] = useState<Ticket>();
  return (
    <SettlementGate id={id}>{(row) => done ? (
      <Page title="Dispute submitted" back={{ to: `payments/${row.id}`, label: "Settlement" }}>
        <Notice tone="success" title={`Request #${done.id} submitted`}>Our finance team will review settlement #{row.id} ({money(row.total_paise)}) and reply in your support thread within one working day.</Notice>
        <Link className="fm-button fm-button--primary" to={`account/support/${done.id}`}>Open the conversation</Link>
      </Page>
    ) : (
      <Page title="Raise settlement dispute" back={{ to: `payments/${row.id}`, label: "Settlement" }}>
        <Card label="Reference">
          <p className="fm-eyebrow">Reference</p>
          <div className="fm-po-head"><p className="fm-strong">Settlement #{row.id} · {poNumber(row.order_id)}</p><Chip tone={statusLabel[row.status][1]}>{statusLabel[row.status][0]}</Chip></div>
          <p className="fm-muted">{row.product}{row.paid_at ? ` · paid ${dateOnly(row.paid_at)}` : ""}</p>
          <strong className="fm-price fm-price--lg">{money(row.total_paise)}</strong>
        </Card>
        <DisputeForm subject={`Settlement #${row.id} · ${poNumber(row.order_id)}`} orderId={row.order_id} reasons={settlementReasons} onDone={setDone} />
      </Page>
    )}</SettlementGate>
  );
}
