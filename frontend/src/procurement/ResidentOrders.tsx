import { useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { formatRate, staffError, writeStaff } from "../api/procurement";
import OrderSupport from "./OrderSupport";
import ResidentTickets from "./ResidentTickets";

interface StagedOrder {
  id: number;
  apartment_name: string;
  status: "staged" | "cancelled";
  starts_at: string;
  ends_at: string;
  total_paise: number;
  items: Array<{ pack_id: number; product_name: string; name: string; quantity: number }>;
}

const path = "staff/resident-orders/";
const date = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata",
});

export default function ResidentOrders({ heading: Heading }: { heading: "h1" | "h2" }) {
  const [orders, setOrders] = useState<StagedOrder[]>();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<number>();
  const [load, setLoad] = useState(0);
  const [traced, setTraced] = useState<number>();

  useEffect(() => {
    let active = true;
    void intakeRequest<{ orders: StagedOrder[] }>(path).then(
      ({ orders }) => { if (active) setOrders(orders); },
      (cause: unknown) => { if (active) setError(staffError(cause)); },
    );
    return () => { active = false; };
  }, [load]);

  async function cancel(event: FormEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    const reason = new FormData(event.currentTarget).get("reason");
    setBusy(id);
    setError("");
    setMessage("");
    try {
      const updated = await writeStaff<StagedOrder>(path + id + "/cancel/", { reason });
      setOrders((current) => current?.map((order) => order.id === updated.id ? updated : order));
      setMessage("Order #" + id + " cancelled. Its stock reservations were released.");
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section className="intake">
      <Heading>Resident orders</Heading>
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p className="intake-success" role="status">{message}</p>}
      {!orders && (error
        ? <button type="button" onClick={() => { setError(""); setLoad((current) => current + 1); }}>Retry</button>
        : <p role="status">Loading resident orders…</p>)}
      <ResidentTickets />
      {orders?.length === 0 && <p>No resident orders yet.</p>}
      {orders?.map((order) => (
        <article className="intake-card" key={order.id}>
          <div className="intake-heading">
            <h3>Order #{order.id} · {order.apartment_name}</h3>
            <span className="intake-status">{order.status === "staged" ? "Staged" : "Cancelled"}</span>
          </div>
          <p>{date.formatRange(new Date(order.starts_at), new Date(order.ends_at))} IST</p>
          <ul>
            {order.items.map((item) => <li key={item.pack_id}>{item.quantity} × {item.product_name} ({item.name})</li>)}
          </ul>
          <p><strong>{formatRate(order.total_paise)}</strong></p>
          <button type="button" aria-expanded={traced === order.id} onClick={() => {
            setTraced((current) => current === order.id ? undefined : order.id);
          }}>Trace order #{order.id}</button>
          {traced === order.id && <OrderSupport orderId={order.id} />}
          {order.status === "staged" && (
            <form onSubmit={(event) => void cancel(event, order.id)}>
              <label>Cancellation reason<input name="reason" required maxLength={500} /></label>
              <div><button className="intake-danger" type="submit" disabled={busy !== undefined}>
                {busy === order.id ? "Cancelling…" : "Cancel order and release stock"}
              </button></div>
            </form>
          )}
        </article>
      ))}
    </section>
  );
}
