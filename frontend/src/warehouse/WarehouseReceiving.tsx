import { useEffect, useState } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, type ReceivingDetail, type ReceivingOrder } from "../api/procurement";
import ReceiptForm from "./ReceiptForm";
import LotCard from "./LotCard";

const receivingPath = "staff/receiving-orders/";

export default function WarehouseReceiving({ heading }: { heading: "h1" | "h2" }) {
  const Heading = heading;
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
      <Heading>Warehouse receipts</Heading>
      {error && <div className="intake-error"><p role="alert">{error}</p><button type="button" onClick={loadOrders}>Refresh orders</button></div>}
      {notice && <p role="status" className="intake-success">{notice}</p>}
      <div className="intake-columns">
        <section className="intake-card intake-group">
          <h2>Issued orders</h2>
          {!orders && !error && <p role="status">Loading issued orders…</p>}
          {orders?.length === 0 && <p className="intake-muted">No issued orders to receive.</p>}
          {orders?.map((item) => (
            <article className="intake-card intake-row" key={item.id}>
              <h3>{item.product}</h3>
              <p className="intake-muted">PO-{item.id} · {item.remaining_quantity} {item.unit} open</p>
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
          {!order && !loading && <p className="intake-muted">Choose an issued order to enter a receipt.</p>}
          {order && (
            <>
              <div className="staff-metrics">
                <strong>{order.quantity} {order.unit} ordered</strong>
                <strong>{order.received_quantity} {order.unit} received</strong>
                <strong>{order.remaining_quantity} {order.unit} remaining</strong>
              </div>
              {Number(order.remaining_quantity) > 0 ? (
                <ReceiptForm key={order.id} order={order} busy={loading || saving} setSaving={setSaving}
                  onPosted={async (code) => {
                    await refreshOrder(order.id);
                    setNotice(`Receipt posted. Lot ${code}`);
                  }} />
              ) : <p>Order fully received.</p>}
              <h3>Received lots</h3>
              {order.receipts.length === 0 && <p className="intake-muted">No lots received for this order.</p>}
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
