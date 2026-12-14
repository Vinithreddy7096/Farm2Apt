import { useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, writeStaff } from "../api/procurement";
import { formatPaise } from "../checkout/residentApi";
import { EmptyState } from "../intake/presentation";

interface Settlement {
  id: number;
  order_id: number;
  product: string;
  unit: string;
  status: "draft" | "approved" | "paid";
  total_paise: number;
  payout_reference: string | null;
  payout_evidence?: string;
  paid_to?: string;
  payout_account?: { holder_name: string; bank_name: string; account_number: string; ifsc: string; upi_id: string } | null;
  variance_paise?: number;
  lines: Array<{
    id: number;
    receipt_id: number;
    acceptance: string;
    quantity: string;
    rate_paise: number;
    amount_paise: number;
  }>;
  adjustments: Array<{ amount_paise: number; reason: string; created_at: string }>;
}

interface Queue {
  pending_orders: Array<{ id: number; product: string; supplier_id: number }>;
  settlements: Settlement[];
}

const queuePath = "staff/settlements/";
const statusLabel = { draft: "Pending approval", approved: "Approved", paid: "Paid" };
const statusTone = { draft: "intake-status--pending", approved: "intake-status--approved", paid: "intake-status--reviewed" };

function SettlementCard({ row, finance, busy, act }: {
  row: Settlement;
  finance: boolean;
  busy: boolean;
  act: (path: string, data: object) => void;
}) {
  const path = queuePath + row.id + "/";
  function submitAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    act(path + "adjust/", { amount_paise: Number(form.get("amount")), reason: form.get("reason") });
  }

  function submitPayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    act(path + "payout/", { reference: form.get("reference"), evidence: form.get("evidence") });
  }

  return (
    <article className="p5-card">
      <div className="p5-card-heading">
        <h3>{row.product} · PO {row.order_id}</h3>
        <span className={"intake-status " + statusTone[row.status]}>{statusLabel[row.status]}</span>
      </div>
      <p className="settlement-total">{formatPaise(row.total_paise)}</p>
      {row.payout_reference && <p>Payout reference {row.payout_reference}</p>}
      {row.paid_to && <p>Paid to {row.paid_to}</p>}
      {finance && row.status !== "paid" && (row.payout_account
        ? <p>Pay to {row.payout_account.holder_name} · {row.payout_account.bank_name} · {row.payout_account.account_number} · {row.payout_account.ifsc}{row.payout_account.upi_id ? ` · UPI ${row.payout_account.upi_id}` : ""}</p>
        : <p className="p5-warning">The farmer has no verified bank account yet.</p>)}
      {row.payout_evidence && <p>Evidence {row.payout_evidence}</p>}
      {row.variance_paise !== undefined && row.variance_paise !== 0 && (
        <p className="p5-warning">Reconciliation variance {formatPaise(row.variance_paise)}</p>
      )}
      <details>
        <summary>Receipt lines and adjustments</summary>
        <ul className="p5-rows">
          {row.lines.map((line) => (
            <li key={line.id}>
              Receipt {line.receipt_id} · {line.acceptance === "receipt" ? "Accepted" : "Released from quarantine"}
              <br />{line.quantity} {row.unit} × {formatPaise(line.rate_paise)} = {formatPaise(line.amount_paise)}
            </li>
          ))}
          {row.adjustments.map((entry, index) => (
            <li key={index}>Adjustment {formatPaise(entry.amount_paise)} · {entry.reason}</li>
          ))}
        </ul>
      </details>
      {finance && row.status === "draft" && (
        <div className="p5-payment">
          <form className="p5-form-pair" onSubmit={submitAdjustment}>
            <label>Adjustment in paise<input name="amount" type="number" step="1" required disabled={busy} /></label>
            <label>Adjustment reason<input name="reason" maxLength={500} required disabled={busy} /></label>
            <button disabled={busy}>Record adjustment</button>
          </form>
          <button type="button" disabled={busy} onClick={() => act(path + "approve/", {})}>Approve settlement</button>
        </div>
      )}
      {finance && row.status === "approved" && (
        <form className="p5-payment" onSubmit={submitPayout}>
          <label>External payout reference<input name="reference" maxLength={160} required disabled={busy} /></label>
          <label>Evidence reference (optional)<input name="evidence" maxLength={500} disabled={busy} /></label>
          <button disabled={busy}>Record payout reference</button>
        </form>
      )}
    </article>
  );
}

export default function Settlements({ finance = false }: { finance?: boolean }) {
  const [data, setData] = useState<Queue>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    return finance ? intakeRequest<Queue>(queuePath) : {
      pending_orders: [], settlements: await intakeRequest<Settlement[]>("supplier/settlements/"),
    };
  }

  useEffect(() => {
    let active = true;
    load().then((result) => { if (active) setData(result); })
      .catch((cause) => { if (active) setError(staffError(cause)); });
    return () => { active = false; };
  }, [finance]);

  async function act(path: string, value: object) {
    setBusy(true);
    setError("");
    try {
      await writeStaff(path, value);
      setData(await load());
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="intake p5-workspace intake-card panel-section" aria-labelledby={finance ? "settlement-queue-title" : "my-settlements-title"}>
      <div className="panel-head">
        <h2 id={finance ? "settlement-queue-title" : "my-settlements-title"}>{finance ? "Farmer settlement queue" : "My settlements"}</h2>
        <p className="intake-muted">{finance
          ? "Import accepted receipts into draft settlements, adjust, approve and record payouts."
          : "Payouts for produce accepted at the collection hub."}</p>
      </div>
      {error && <p className="intake-error" role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading settlements…</p>}
      {!!data?.pending_orders.length && (
        <section className="panel-section" aria-labelledby="settlement-imports-title">
          <h3 id="settlement-imports-title">Ready to import <span className="count-pill">{data.pending_orders.length}</span></h3>
          <ul className="queue-rows">
            {data.pending_orders.map((order) => (
              <li key={order.id}>
                <span className="queue-row-text"><strong>{order.product}</strong><span className="intake-muted">PO {order.id} · Supplier #{order.supplier_id}</span></span>
                <button type="button" className="staff-outline" disabled={busy}
                  aria-label={"Import accepted receipts · " + order.product + " · PO " + order.id}
                  onClick={() => void act(queuePath + "purchase-orders/" + order.id + "/sync/", {})}>
                  Import accepted receipts
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data && data.settlements.length === 0 && (
        <EmptyState title="No settlements recorded.">{finance
          ? "Import accepted receipts above to start a settlement."
          : "Settlements appear once the hub accepts your produce."}</EmptyState>
      )}
      <div className="p5-cards">
        {data?.settlements.map((row) => (
          <SettlementCard key={row.id} row={row} finance={finance} busy={busy}
            act={(path, value) => void act(path, value)} />
        ))}
      </div>
    </section>
  );
}
