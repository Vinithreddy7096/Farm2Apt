import { useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, writeStaff } from "../api/procurement";
import { formatPaise } from "../checkout/residentApi";

interface Settlement {
  id: number;
  order_id: number;
  product: string;
  unit: string;
  status: "draft" | "approved" | "paid";
  total_paise: number;
  payout_reference: string | null;
  payout_evidence?: string;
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
        <span>{statusLabel[row.status]}</span>
      </div>
      <p><strong>{formatPaise(row.total_paise)}</strong></p>
      {row.payout_reference && <p>Payout reference {row.payout_reference}</p>}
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
    <section className="p5-workspace">
      <h2>{finance ? "Farmer settlement queue" : "My settlements"}</h2>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Loading settlements…</p>}
      {data?.pending_orders.map((order) => (
        <p key={order.id}>
          <button disabled={busy} onClick={() => void act(queuePath + "purchase-orders/" + order.id + "/sync/", {})}>
            Import accepted receipts · {order.product} · PO {order.id}
          </button>
        </p>
      ))}
      {data && data.settlements.length === 0 && <p>No settlements recorded.</p>}
      <div className="p5-cards">
        {data?.settlements.map((row) => (
          <SettlementCard key={row.id} row={row} finance={finance} busy={busy}
            act={(path, value) => void act(path, value)} />
        ))}
      </div>
    </section>
  );
}
