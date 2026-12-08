import { useCallback, useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, writeStaff } from "../api/procurement";
import { formatIndiaTime } from "../campaigns/campaign";
import { formatPaise, formatWindow } from "../checkout/residentApi";
import useOnline from "../checkout/useOnline";
import { deliveryLine, fulfillmentLabel, type Driver, type FulfillmentLine, type FulfillmentOrder, type WarehouseQueue } from "./fulfillment";

const path = "staff/fulfillment/";

type Save = (orderId: number, operation: string, data: object) => void;

function QuantityForm({ order, action, busy, save }: { order: FulfillmentOrder; action: "pick" | "pack"; busy: boolean; save: Save }) {
  const picking = action === "pick";
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const items = order.items.map((line) => ({ order_line_id: line.id, quantity: Number(values.get(String(line.id))) }));
    save(order.order_id, action, { items });
  }
  return (
    <form onSubmit={submit}>
      <p className="intake-muted">Enter {picking ? "picked" : "packed"} packs per line. Enter the exact quantity for any shortage.</p>
      {order.items.map((line) => {
        const maximum = picking ? line.ordered_quantity : line.picked_quantity ?? 0;
        return (
          <label key={line.id}>{picking ? "Picked" : "Packed"} packs · {line.product_name} · {line.name}
            <input name={String(line.id)} type="number" min="0" max={maximum} step="1" defaultValue={maximum} required disabled={busy} />
          </label>
        );
      })}
      <button type="submit" disabled={busy}>{picking ? "Save picked quantities" : "Save packed quantities"}</button>
    </form>
  );
}

function Assignment({ order, drivers, busy, save }: { order: FulfillmentOrder; drivers: Driver[]; busy: boolean; save: Save }) {
  return (
    <>
      <form onSubmit={(event) => {
        event.preventDefault();
        const driver_id = Number(new FormData(event.currentTarget).get("driver"));
        save(order.order_id, "assign", { driver_id });
      }}>
        <label>Assigned driver
          <select name="driver" defaultValue={order.driver?.id ?? ""} required disabled={busy || !drivers.length}>
            <option value="" disabled>Choose a driver</option>
            {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.username}</option>)}
          </select>
        </label>
        <button type="submit" className="staff-outline" disabled={busy || !drivers.length}>Assign driver</button>
      </form>
      <div className="p5-actions">
        <button type="button" disabled={busy || !order.driver} onClick={() => save(order.order_id, "dispatch", {})}>Dispatch order</button>
      </div>
    </>
  );
}

function ReturnDecision({ order, line, busy, save }: { order: FulfillmentOrder; line: FulfillmentLine; busy: boolean; save: Save }) {
  const record = line.return;
  if (!record) return null;
  if (record.state !== "awaiting") {
    return (
      <p className="p5-return">
        Return · {record.returned_quantity} back, {record.restocked_quantity} restocked
        {record.state === "rejected" && " (rejected)"} · {record.reason}
      </p>
    );
  }
  const dispatched = line.packed_quantity ?? 0;
  return (
    <form className="p5-return" onSubmit={(event) => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      save(order.order_id, "returns", {
        order_line_id: line.id,
        returned_quantity: Number(values.get("returned")),
        restock_quantity: Number(values.get("restock")),
        reason: String(values.get("reason")).trim(),
      });
    }}>
      <p className="intake-muted">Returned packs stay out of stock until you record a quality decision. Enter 0 to restock to reject them.</p>
      <div className="p5-form-pair">
        <label>Packs returned<input name="returned" type="number" min="0" max={dispatched} step="1" defaultValue={dispatched} required disabled={busy} /></label>
        <label>Packs to restock<input name="restock" type="number" min="0" max={dispatched} step="1" defaultValue={0} required disabled={busy} /></label>
      </div>
      <label>Quality decision reason<input name="reason" required maxLength={500} disabled={busy} /></label>
      <button type="submit" disabled={busy}>Record return decision</button>
    </form>
  );
}

export default function WarehouseFulfillment({ heading: Heading }: { heading: "h1" | "h2" }) {
  const online = useOnline();
  const [queue, setQueue] = useState<WarehouseQueue>();
  const [selectedId, setSelectedId] = useState<number>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);

  const refresh = useCallback(async () => {
    setError("");
    try {
      setQueue(await intakeRequest<WarehouseQueue>(path));
      setNeedsRefresh(false);
    } catch (cause) {
      setError(staffError(cause));
    }
  }, []);

  useEffect(() => { if (online) void refresh(); }, [online, refresh]);

  async function save(orderId: number, operation: string, data: object) {
    setBusy(true);
    setError("");
    try {
      const entry = await writeStaff<FulfillmentOrder>(path + orderId + "/" + operation + "/", data);
      setQueue((current) => current && {
        ...current,
        orders: current.orders.map((order) => order.order_id === entry.order_id ? entry : order),
      });
    } catch (cause) {
      setError(staffError(cause));
      setNeedsRefresh(true);
    } finally {
      setBusy(false);
    }
  }

  const blocked = !online || busy || needsRefresh;
  const current = queue?.orders.find((order) => order.order_id === selectedId) ?? queue?.orders[0];
  return (
    <section className="intake p5-workspace" aria-label="Warehouse fulfillment">
      <div className="p5-title">
        <Heading>Warehouse fulfillment</Heading>
        <button type="button" className="staff-outline" disabled={!online || busy} onClick={() => void refresh()}>Refresh fulfillment</button>
      </div>
      {!online && <p role="status">You’re offline. Reconnect before updating an order.</p>}
      {error && <p role="alert" className="intake-error">{error}</p>}
      {needsRefresh && <p>Refresh the fulfillment queue before trying this action again.</p>}
      {!queue && !error && online && <p role="status">Loading eligible orders…</p>}
      {queue?.orders.length === 0 && <p>No paid, qualified orders are awaiting fulfillment.</p>}
      {queue && current && (
        <div className="p5-split p5-warehouse">
          <section className="intake-card" aria-label="Qualified orders">
            <div className="p5-card-heading"><h2>Qualified orders</h2><span className="intake-status">{queue.orders.length}</span></div>
            <ul className="p5-queue">
              {queue.orders.map((order) => (
                <li key={order.order_id}>
                  <button type="button" className="staff-outline" aria-pressed={order.order_id === current.order_id}
                    disabled={busy} onClick={() => setSelectedId(order.order_id)}>
                    <strong>Order #{order.order_id}</strong>
                    <span>{order.apartment_name}</span>
                    <span>{fulfillmentLabel[order.state]}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <FulfillmentDetails order={current} drivers={queue.drivers} blocked={blocked} save={save} key={current.order_id} />
        </div>
      )}
    </section>
  );
}

function FulfillmentDetails({ order, drivers, blocked, save }: {
  order: FulfillmentOrder;
  drivers: Driver[];
  blocked: boolean;
  save: Save;
}) {
  return (
    <article className="intake-card p5-stop">
      <div className="p5-card-heading">
        <h2>Order #{order.order_id}</h2>
        <span className="intake-status" role="status">{fulfillmentLabel[order.state]}</span>
      </div>
      <p><strong>{order.apartment_name}</strong></p>
      <p className="intake-muted">{formatWindow(order)}</p>
      {order.delivery && <p className="p5-handover"><strong>Handover</strong> {deliveryLine(order.delivery)}</p>}
      <ul className="p5-rows">
        {order.items.map((line) => (
          <li key={line.id}>
            <strong>{line.product_name} · {line.name}</strong>
            <p className="intake-muted">{line.lot_code} · {line.ordered_quantity} ordered</p>
            {line.picked_quantity !== null && <span>{line.picked_quantity} picked</span>}
            {line.packed_quantity !== null && <span> · {line.packed_quantity} packed</span>}
            {order.state === "failed" && <ReturnDecision order={order} line={line} busy={blocked} save={save} />}
          </li>
        ))}
      </ul>
      {order.driver && <p>Driver · {order.driver.username}</p>}
      {order.handoff_at && <p>Recorded {formatIndiaTime(order.handoff_at)}</p>}
      {order.proof && <p>{order.proof}</p>}
      {order.refund_paise > 0 && <p>Refund {formatPaise(order.refund_paise)}</p>}
      {(order.state === "ready" || order.state === "picked") && (
        <QuantityForm key={order.state} order={order} action={order.state === "ready" ? "pick" : "pack"} busy={blocked} save={save} />
      )}
      {order.state === "packed" && <Assignment key={order.driver?.id ?? 0} order={order} drivers={drivers} busy={blocked} save={save} />}
    </article>
  );
}
