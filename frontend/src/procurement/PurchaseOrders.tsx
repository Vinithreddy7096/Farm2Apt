import { PickupDriver } from "../fulfillment/DriverPanels";
import { useEffect, useState, type FormEvent } from "react";
import { intakeRequest, type StaffOffer } from "../api/intake";
import { formatRate, orderPath, ordersPath, parseRate, staffError, writeStaff, type Order } from "../api/procurement";
import { EmptyState, OfferSummary, PageHead } from "../intake/presentation";

type Selection = { offer: StaffOffer } | { order: Order };
const events: Record<string, string> = {
  created: "Draft created", terms_changed: "Terms changed", issued: "Order issued", pickup_scheduled: "Pickup scheduled",
  accepted: "Farmer accepted", declined: "Farmer declined", adjust_requested: "Farmer requested an adjustment",
  adjust_approved: "Adjustment approved", adjust_rejected: "Adjustment declined", marked_ready: "Farmer marked ready",
};
const responses = { pending: "Awaiting farmer", accepted: "Farmer accepted", declined: "Farmer declined" };
const adjustmentReasons: Record<string, string> = { weather: "Weather or rain", partial_harvest: "Partial harvest", market_rate: "Market rate", other: "Other" };

/** datetime-local value in India time for an ISO timestamp. */
function localInput(iso: string | null) {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export default function PurchaseOrders({ heading }: { heading: "h1" | "h2" }) {
  const [offers, setOffers] = useState<StaffOffer[]>();
  const [orders, setOrders] = useState<Order[]>([]);
  const [selected, select] = useState<Selection>();
  const [loadingError, setLoadingError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmIssue, setConfirmIssue] = useState(false);

  async function load() {
    setLoadingError("");
    try {
      const [reviewed, listed] = await Promise.all([
        intakeRequest<StaffOffer[]>("staff/supply-offers/?state=reviewed"),
        intakeRequest<Order[]>(ordersPath),
      ]);
      setOffers(reviewed);
      setOrders(listed);
      select((current) => {
        if (current && "order" in current) {
          const order = listed.find((row) => row.id === current.order.id);
          return order ? { order } : undefined;
        }
        if (!current) return undefined;
        const order = listed.find((row) => row.offer_id === current.offer.id);
        return order ? { order } : current;
      });
    } catch (cause) {
      setLoadingError(staffError(cause));
    }
  }

  useEffect(() => { void load(); }, []);

  function choose(current: Selection) {
    select(current);
    setError("");
    setNotice("");
    setConfirmIssue(false);
  }

  async function changeOrder(action: () => Promise<Order>, message: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const order = await action();
      setOrders((previous) => previous.some((row) => row.id === order.id)
        ? previous.map((row) => row.id === order.id ? order : row)
        : [order, ...previous]);
      select({ order });
      setConfirmIssue(false);
      setNotice(message);
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(false);
    }
  }

  const order = selected && "order" in selected ? selected.order : undefined;
  const offer = selected && "offer" in selected ? selected.offer : undefined;
  const awaiting = offers?.filter((item) => !orders.some((row) => row.offer_id === item.id));

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void changeOrder(() => {
      const body = {
        quantity: String(fields.get("quantity")),
        price_paise: parseRate(String(fields.get("rate"))),
        reason: String(fields.get("reason")),
      };
      return order
        ? writeStaff<Order>(orderPath(order.id), body, "PATCH")
        : writeStaff<Order>(ordersPath, { ...body, offer_id: offer!.id });
    }, order ? "Draft updated." : "Draft created.");
  }

  const product = order?.product ?? offer?.product;
  const unit = order?.unit ?? offer?.unit;
  const originalQuantity = order?.original_quantity ?? offer?.quantity;
  const originalRate = order?.original_price_paise ?? offer?.expected_price_paise;
  return (
    <section className="intake" aria-label="Purchase orders">
      <PageHead heading={heading} title="Purchase orders" eyebrow="Procurement">
        Turn reviewed offers into company purchase orders. Issuing an order freezes its terms.
      </PageHead>
      {loadingError && <div className="intake-error"><p role="alert">{loadingError}</p><button type="button" onClick={load}>Retry</button></div>}
      {!offers && !loadingError && <p role="status">Loading reviewed offers and orders…</p>}
      {notice && <p role="status" className="intake-success">{notice}</p>}
      <div className="intake-columns">
        <section className="intake-card intake-group">
          <div className="panel-head">
            <h2>Reviewed offers</h2>
            {awaiting && <span className="count-pill">{awaiting.length} ready</span>}
          </div>
          {awaiting?.length === 0 && <EmptyState title="No reviewed offers awaiting an order." />}
          {awaiting?.map((item) => (
            <article className="intake-card intake-row" key={item.id}>
              <h3>{item.product} <span className="intake-byline">{item.supplier_username}</span></h3>
              <OfferSummary offer={item} />
              <button type="button" className="intake-outline" disabled={busy} onClick={() => choose({ offer: item })}>
                <span aria-hidden="true">Draft order</span><span className="sr-only">Draft order for {item.product}</span>
              </button>
            </article>
          ))}
          <div className="panel-head panel-head--split">
            <h2>Company orders</h2>
            <span className="count-pill">{orders.length}</span>
          </div>
          {offers && orders.length === 0 && <EmptyState title="No purchase orders yet." />}
          {orders.map((row) => (
            <button type="button" className="intake-outline staff-order-select" aria-pressed={order?.id === row.id}
              disabled={busy} key={row.id} onClick={() => choose({ order: row })}>
              <span className="staff-order-id">PO-{row.id}</span> {row.product}
              <span className={`intake-status intake-status--${row.status}`}>{row.status === "issued" ? "Issued" : "Draft"}</span>
              {row.status === "issued" && <span className="intake-muted"> · {responses[row.supplier_response]}{row.adjustments.some((entry) => entry.status === "open") ? " · adjustment requested" : ""}</span>}
            </button>
          ))}
        </section>
        <section className="intake-card intake-group">
          <div className="panel-head panel-head--split">
            <h2>{order ? `PO-${order.id}` : "Order terms"}</h2>
            {order && <span className={`intake-status intake-status--${order.status}`}>{order.status === "issued" ? "Issued · terms frozen" : "Draft"}</span>}
          </div>
          {!selected && <EmptyState title="Choose a reviewed offer or company order." />}
          {selected && unit && originalRate !== undefined && (
            <>
              <div className="staff-metrics">
                <section className="intake-card term-card">
                  <h3>Original offer</h3>
                  <p>{product} · {originalQuantity} {unit}</p>
                  <p>{formatRate(originalRate)} per {unit}</p>
                </section>
                {order && <section className="intake-card term-card term-card--current">
                  <h3>{order.status === "issued" ? "Issued terms" : "Current draft"}</h3>
                  <p>{order.quantity} {unit} · {formatRate(order.price_paise)} per {unit}</p>
                  {order.status === "issued" && <p>{order.remaining_quantity} {unit} remaining to receive</p>}
                </section>}
              </div>
              {error && <div className="intake-error">
                <p role="alert">{error}</p>
                <button type="button" disabled={busy} onClick={() => { setConfirmIssue(false); setError(""); void load(); }}>Refresh order</button>
              </div>}
              {order?.status !== "issued" && (
                <form key={order ? `order-${order.id}-${order.quantity}-${order.price_paise}` : `offer-${offer?.id}`} onSubmit={save}>
                  <fieldset className="intake-fields" disabled={busy || confirmIssue}>
                    <div className="intake-field-pair">
                      <label>Negotiated quantity<input name="quantity" type="number" min="0.001" step="0.001" defaultValue={order?.quantity ?? originalQuantity} required /></label>
                      <label>Rate per unit (INR)<input name="rate" inputMode="decimal" defaultValue={((order?.price_paise ?? originalRate) / 100).toFixed(2)} required /></label>
                    </div>
                    <label>Change reason<textarea name="reason" maxLength={500} rows={2} /></label>
                    <button type="submit">{order ? "Save draft" : "Create draft"}</button>
                  </fieldset>
                </form>
              )}
              {order?.status === "draft" && (confirmIssue ? (
                <div className="intake-review">
                  <p>Issue the saved terms of {order.quantity} {unit} at {formatRate(order.price_paise)} per {unit}? Issuing freezes these terms.</p>
                  <div className="intake-actions">
                    <button type="button" disabled={busy} onClick={() => void changeOrder(
                      () => writeStaff<Order>(orderPath(order.id) + "issue/", {
                        quantity: order.quantity, price_paise: order.price_paise,
                      }), "Order issued."
                    )}>Confirm issue</button>
                    <button type="button" disabled={busy} className="intake-outline" onClick={() => setConfirmIssue(false)}>Cancel</button>
                  </div>
                </div>
              ) : <button type="button" disabled={busy} className="intake-outline" onClick={() => setConfirmIssue(true)}>Issue order</button>)}
              {order && <section className="intake-group" aria-label="Farmer side">
                <h3>Farmer & pickup</h3>
                <dl className="facts">
                  <div><dt>Farmer response</dt><dd>{order.status === "issued" ? responses[order.supplier_response] : "Sent when issued"}{order.response_reason ? ` · ${order.response_reason}` : ""}</dd></div>
                  <div><dt>Pickup</dt><dd>{order.pickup_at ? new Date(order.pickup_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Not scheduled"}</dd></div>
                  {order.ready_at && <div><dt>Ready at farm gate</dt><dd>{new Date(order.ready_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}{order.crates ? ` · ${order.crates} crates` : ""}</dd></div>}
                </dl>
                {order.status === "issued" && (
                  <PickupDriver orderId={order.id} pickup={order.pickup} disabled={order.supplier_response === "declined" || order.received_quantity !== "0.000"}
                    onAssigned={() => void load()} />
                )}
                {order.received_quantity === "0.000" && order.supplier_response !== "declined" && (
                  <form className="p5-form-pair" key={`pickup-${order.id}-${order.pickup_at}`} onSubmit={(event) => {
                    event.preventDefault();
                    const value = String(new FormData(event.currentTarget).get("pickup"));
                    void changeOrder(() => writeStaff<Order>(orderPath(order.id) + "pickup/", { pickup_at: value + ":00+05:30" }), "Pickup scheduled.");
                  }}>
                    <label>Pickup time (IST)<input name="pickup" type="datetime-local" required defaultValue={localInput(order.pickup_at)} disabled={busy} /></label>
                    <button disabled={busy}>{order.pickup_at ? "Change pickup" : "Schedule pickup"}</button>
                  </form>
                )}
                {order.adjustments.map((entry) => (
                  <div key={entry.id} className="intake-review">
                    <p><strong>Adjustment request · {entry.status}</strong> · {entry.quantity} {unit} at {formatRate(entry.price_paise)} per {unit} · {adjustmentReasons[entry.reason] ?? entry.reason}</p>
                    {entry.note && <p>{entry.note}</p>}
                    {entry.response && <p className="intake-muted">Response: {entry.response}</p>}
                    {entry.status === "open" && (
                      <form onSubmit={(event) => {
                        event.preventDefault();
                        const fields = new FormData(event.currentTarget);
                        const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
                        const decision = submitter?.value === "reject" ? "reject" : "approve";
                        void changeOrder(() => writeStaff<Order>(`staff/order-adjustments/${entry.id}/resolve/`, { decision, response: fields.get("response") }),
                          decision === "approve" ? "Adjustment approved; the order now carries the farmer's terms." : "Adjustment declined.");
                      }}>
                        <label>Response to the farmer<textarea name="response" required maxLength={500} rows={2} disabled={busy} /></label>
                        <div className="intake-actions">
                          <button type="submit" value="approve" disabled={busy}>Approve new terms</button>
                          <button type="submit" value="reject" className="intake-danger" disabled={busy}>Decline</button>
                        </div>
                      </form>
                    )}
                  </div>
                ))}
              </section>}
              {order && <section className="intake-group">
                <h3>Audit history</h3>
                <ol className="staff-history">
                  {order.history.map((entry, index) => (
                    <li key={index}>
                      <strong>{events[entry.action] ?? entry.action}</strong> · <time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString("en-IN")}</time>
                      {entry.actor_id != null && <span> · Staff #{entry.actor_id}</span>}
                      {entry.before.quantity && entry.after.quantity && <p>
                        {entry.before.quantity} {unit} at {formatRate(entry.before.price_paise!)} → {entry.after.quantity} {unit} at {formatRate(entry.after.price_paise!)}
                      </p>}
                      {entry.reason && <p>{entry.reason}</p>}
                    </li>
                  ))}
                </ol>
              </section>}
            </>
          )}
        </section>
      </div>
    </section>
  );
}
