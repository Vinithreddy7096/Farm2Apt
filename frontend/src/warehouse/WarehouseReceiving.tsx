import { pickupLine } from "../fulfillment/DriverPanels";
import { useEffect, useState } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, type ReceivingDetail, type ReceivingOrder } from "../api/procurement";
import ReceiptForm from "./ReceiptForm";
import LotCard from "./LotCard";
import { EmptyState, PageHead } from "../intake/presentation";

const receivingPath = "staff/receiving-orders/";

export default function WarehouseReceiving({ heading }: { heading: "h1" | "h2" }) {
  const [orders, setOrders] = useState<ReceivingOrder[]>();
  const [order, setOrder] = useState<ReceivingDetail>();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadOrders() {
    setError("");
    try {
      setOrders(await intakeRequest<ReceivingOrder[]>(receivingPath));
    } catch (cause) {
      setError(staffError(cause));
    }
  }

  useEffect(() => { void loadOrders(); }, []);

  async function refreshOrder(id: number) {
    const refreshed = await intakeRequest<ReceivingDetail>(`${receivingPath}${id}/`);
    setOrder(refreshed);
    setOrders((previous) => previous?.map((item) => item.id === id ? refreshed : item));
  }

  async function choose(id: number) {
    setLoading(true);
    setNotice("");
    setError("");
    try {
      await refreshOrder(id);
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="intake" aria-label="Warehouse receiving">
      <PageHead heading={heading} title="Warehouse receipts" eyebrow="Collection hub">
        Record physical intake, split accepted, quarantined and rejected quantities, and resolve held lots.
      </PageHead>
      {error && <div className="intake-error"><p role="alert">{error}</p><button type="button" onClick={loadOrders}>Refresh orders</button></div>}
      {notice && <p role="status" className="intake-success">{notice}</p>}
      <div className="intake-columns">
        <section className="intake-card intake-group scroll-panel">
          <div className="panel-head panel-head--split">
            <h2>Issued orders</h2>
            {orders && <span className="count-pill">{orders.length} active</span>}
          </div>
          {!orders && !error && <p role="status">Loading issued orders…</p>}
          {orders?.length === 0 && <EmptyState title="No issued orders to receive.">New orders appear here once procurement issues them.</EmptyState>}
          {orders?.map((item) => (
            <article className={`intake-card intake-row queue-card${order?.id === item.id ? " is-selected" : ""}`} key={item.id}>
              <div className="intake-heading">
                <h3><span className="staff-order-id">PO-{item.id}</span> {item.product}</h3>
                <span className={`intake-status ${Number(item.received_quantity) > 0 ? "intake-status--partial" : "intake-status--awaiting"}`}>
                  {Number(item.received_quantity) > 0 ? "Partial receipt" : "Awaiting intake"}
                </span>
              </div>
              <dl className="facts">
                <div><dt>Ordered</dt><dd>{item.quantity} {item.unit}</dd></div>
                <div><dt>Received</dt><dd>{item.received_quantity} {item.unit}</dd></div>
                <div><dt>Open</dt><dd className="facts-accent">{item.remaining_quantity} {item.unit}</dd></div>
              </dl>
              {item.pickup && <p className="intake-muted">{pickupLine(item.pickup)}</p>}
              <button type="button" className="intake-outline" disabled={saving || loading}
                aria-pressed={order?.id === item.id} onClick={() => void choose(item.id)}>
                <span aria-hidden="true">Receive order</span><span className="sr-only">Receive {item.product}</span>
              </button>
            </article>
          ))}
        </section>
        <section className="intake-card intake-group">
          <h2>{order ? `PO-${order.id} · ${order.product}` : "Receipt details"}</h2>
          {loading && <p role="status">Loading receipt details…</p>}
          {!order && !loading && <EmptyState title="Choose an issued order to enter a receipt." />}
          {order && (
            <>
              <div className="metrics metrics--compact">
                <p className="metric"><span className="metric-value">{order.quantity} {order.unit}</span> ordered</p>
                <p className="metric"><span className="metric-value">{order.received_quantity} {order.unit}</span> received</p>
                <p className="metric metric--accent"><span className="metric-value">{order.remaining_quantity} {order.unit}</span> remaining</p>
              </div>
              {Number(order.remaining_quantity) > 0 ? (
                <ReceiptForm key={order.id} order={order} busy={loading || saving} setSaving={setSaving}
                  onPosted={async (code) => {
                    await refreshOrder(order.id);
                    setNotice(`Receipt posted. Lot ${code}`);
                  }} />
              ) : <p className="intake-success">Order fully received.</p>}
              <h3 className="section-title">Received lots</h3>
              {order.receipts.length === 0 && <EmptyState title="No lots received for this order." />}
              {order.receipts.map((receipt) => (
                <LotCard key={receipt.lot.id} receipt={receipt} unit={order.unit} busy={loading || saving} setSaving={setSaving}
                  onDecision={async () => {
                    await refreshOrder(order.id);
                    setNotice("Quarantine decision recorded.");
                  }} />
              ))}
            </>
          )}
        </section>
      </div>
    </section>
  );
}
