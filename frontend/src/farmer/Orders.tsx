import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  clock, harvestDay, message, money, parseRupees, poNumber, qty, rate, request, uploadDocument, value, when,
  type Adjustment, type Application, type FarmerOrder, type Stage, type Ticket,
} from "./api";
import { go, Link } from "./router";
import { paths, reload, useResource } from "./store";
import {
  Card, Chip, Empty, ErrorLine, Facts, Field, Icon, Loading, Notice, Page, Stepper, Tabs, Timeline, type Tone,
} from "./ui";

export const stageLabel: Record<Stage, [string, Tone]> = {
  new: ["Action required", "danger"], accepted: ["Accepted · preparing", "info"], ready: ["Ready for pickup", "warning"],
  collected: ["Collected by driver", "info"],
  received: ["Delivered to hub", "success"], settled: ["Settled", "brand"], declined: ["Declined", "neutral"],
};
const adjustmentReasons: Record<Adjustment["reason"], string> = {
  weather: "Weather / rain", partial_harvest: "Partial harvest", market_rate: "Market rate", other: "Other",
};

function useOrder(id: number) {
  const { data, error, retry } = useResource<FarmerOrder[]>(paths.orders);
  return { order: data?.find((entry) => entry.id === id), loaded: Boolean(data), error, retry };
}

async function act(id: number, action: string, body: object) {
  const order = await request<FarmerOrder>(`${paths.orders}${id}/${action}/`, { method: "POST", body });
  await reload(paths.orders, paths.offers);
  return order;
}

function OrderGate({ id, children }: { id: number; children: (order: FarmerOrder) => ReactNode }) {
  const { order, loaded, error, retry } = useOrder(id);
  if (!loaded) return error ? <ErrorLine text={error} retry={() => void retry()} /> : <Loading what="this purchase order" />;
  if (!order) return <Page title="Purchase order not found" back={{ to: "orders", label: "Orders" }}><Empty title="This order is not in your list." /></Page>;
  return <>{children(order)}</>;
}

function OrderCard({ order }: { order: FarmerOrder }) {
  const [label, tone] = stageLabel[order.stage];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function accept() {
    setBusy(true);
    setError("");
    try { await act(order.id, "respond", { decision: "accept" }); } catch (cause) { setError(message(cause)); } finally { setBusy(false); }
  }
  const settlement = order.settlements.find((row) => row.status === "paid") ?? order.settlements[0];
  return (
    <Card label={poNumber(order.id)} className="fm-po">
      <div className="fm-po-head">
        <div><p className="fm-eyebrow">{poNumber(order.id)}</p><p className="fm-strong">Farm2Apartment Procurement</p></div>
        <Chip tone={tone} icon={order.stage === "new" ? "clock" : undefined}>{label}</Chip>
      </div>
      <div className="fm-po-body">
        <p><Icon name="leaf" size={18} /> {qty(order.quantity, order.unit)} {order.product}</p>
        <strong className="fm-price">{money(value(order.quantity, order.price_paise))}</strong>
        <p className="fm-muted">Rate: {rate(order.price_paise, order.unit)}</p>
        <p className="fm-muted">{order.grade ? `Grade ${order.grade}` : ""}{order.crates ? ` · ${order.crates} crates packed` : ""}</p>
        {order.pickup_at && <p className="fm-muted fm-wide"><Icon name="truck" size={16} /> Pickup: <strong>{when(order.pickup_at)}</strong></p>}
        {order.stage === "settled" && settlement && <p className="fm-muted fm-wide">{qty(order.quality.accepted, order.unit)} accepted · {money(settlement.total_paise)} paid</p>}
      </div>
      <ErrorLine text={error} />
      <div className="fm-actions fm-actions--split">
        {order.stage === "new" ? (
          <>
            <Link className="fm-button fm-button--outline" to={`orders/${order.id}#decline`}>Decline</Link>
            <button type="button" className="fm-button fm-button--primary" disabled={busy} onClick={() => void accept()}>{busy ? "Accepting…" : "Accept PO"}</button>
          </>
        ) : order.stage === "accepted" ? (
          <Link className="fm-button fm-button--primary" to={`orders/${order.id}/prepare`}>Prepare harvest</Link>
        ) : order.stage === "ready" || order.stage === "collected" ? (
          <Link className="fm-button fm-button--outline" to={`orders/${order.id}/tracking`}>Pickup status</Link>
        ) : order.stage === "received" ? (
          <Link className="fm-button fm-button--outline" to={`orders/${order.id}/quality`}>QC results</Link>
        ) : order.stage === "settled" && settlement ? (
          <Link className="fm-button fm-button--outline" to={`payments/${settlement.id}`}><Icon name="file" size={16} />View receipt</Link>
        ) : null}
        <Link className="fm-button fm-button--ghost" to={`orders/${order.id}`}>Details</Link>
      </div>
    </Card>
  );
}

type OrderTab = "new" | "active" | "completed" | "declined";

export function Orders() {
  const { data, error, retry } = useResource<FarmerOrder[]>(paths.orders);
  const [tab, setTab] = useState<OrderTab | undefined>();
  const groups: Record<OrderTab, Stage[]> = {
    new: ["new"], active: ["accepted", "ready", "collected", "received"], completed: ["settled"], declined: ["declined"],
  };
  const rows = data ?? [];
  const count = (key: OrderTab) => rows.filter((order) => groups[key].includes(order.stage)).length;
  const current = tab ?? (count("new") ? "new" : "active");
  const shown = rows.filter((order) => groups[current].includes(order.stage));
  const completed = rows.filter((order) => order.stage === "settled");
  const settledValue = completed.reduce((sum, order) => sum + order.settlements.reduce((total, row) => total + (row.status === "paid" ? row.total_paise : 0), 0), 0);
  const newest = rows.find((order) => order.stage === "new");
  return (
    <Page title="Company purchase orders" lede="Direct procurement from Farm2Apartment." wide>
      {newest && (
        <Link to={`orders/${newest.id}`} className="fm-alert-card">
          <span className="fm-alert-icon"><Icon name="alert" /></span>
          <span><Chip tone="warning">New purchase order</Chip><strong>{poNumber(newest.id)} from Farm2Apartment</strong><span className="fm-muted">Review and respond</span></span>
          <Icon name="chevron" />
        </Link>
      )}
      <ErrorLine text={error} retry={() => void retry()} />
      {!data && !error && <Loading what="purchase orders" />}
      <Tabs label="Purchase order status" value={current} onChange={setTab} options={[
        { value: "new", label: "New", count: count("new") }, { value: "active", label: "Active", count: count("active") },
        { value: "completed", label: "Completed", count: count("completed") }, { value: "declined", label: "Declined", count: count("declined") },
      ]} />
      {current === "completed" && completed.length > 0 && (
        <div className="fm-kpis fm-kpis--3">
          <div className="fm-kpi"><span className="fm-kpi-label">Total settled value</span><span className="fm-kpi-value">{money(settledValue)}</span></div>
          <div className="fm-kpi"><span className="fm-kpi-label">Accepted produce</span><span className="fm-kpi-value">{qty(completed.reduce((sum, order) => sum + (order.unit === "kg" ? Number(order.quality.accepted) : 0), 0), "kg")}</span></div>
          <div className="fm-kpi"><span className="fm-kpi-label">Completed orders</span><span className="fm-kpi-value">{completed.length} POs</span></div>
        </div>
      )}
      {data && shown.length === 0 && (
        <Empty title={{ new: "No new purchase orders", active: "No active orders", completed: "No completed orders yet", declined: "No declined orders" }[current]} icon="file">
          {current === "new" ? "When procurement matches your listed produce, the order appears here for you to accept." : undefined}
        </Empty>
      )}
      <div className="fm-card-grid">{shown.map((order) => <OrderCard key={order.id} order={order} />)}</div>
    </Page>
  );
}

export function OrderDetail({ id, application }: { id: number; application: Application }) {
  const [declining, setDeclining] = useState(window.location.hash === "#decline");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  return (
    <OrderGate id={id}>{(order) => {
      const [label, tone] = stageLabel[order.stage];
      const open = order.adjustments.find((entry) => entry.status === "open");
      async function respond(decision: "accept" | "decline") {
        setBusy(true);
        setError("");
        try {
          await act(order.id, "respond", { decision, reason });
          setDeclining(false);
          setNotice(decision === "accept" ? "Purchase order accepted. Prepare your harvest for pickup." : "Purchase order declined. Procurement has been told.");
        } catch (cause) {
          setError(message(cause));
        } finally {
          setBusy(false);
        }
      }
      return (
        <Page title={poNumber(order.id)} eyebrow="Purchase order" back={{ to: "orders", label: "Orders" }} actions={<Chip tone={tone}>{label}</Chip>}>
          {notice && <p className="fm-success-line" role="status"><Icon name="checkCircle" size={18} />{notice}</p>}
          <Card label="Buyer">
            <div className="fm-row">
              <span className="fm-kpi-icon fm-kpi-icon--brand"><Icon name="shield" /></span>
              <div><p className="fm-eyebrow">Verified buyer</p><p className="fm-strong">Farm2Apartment procurement</p><p className="fm-muted"><Icon name="checkCircle" size={14} /> Company purchase order</p></div>
            </div>
          </Card>
          <Card label="Produce">
            {order.grade && <Chip tone="brand">Grade {order.grade}</Chip>}
            <h2>{order.product}</h2>
            <p className="fm-muted">Harvest {harvestDay(order.harvest_start)}{order.harvest_end !== order.harvest_start ? ` – ${harvestDay(order.harvest_end)}` : ""}</p>
            <div className="fm-tiles">
              <div><span className="fm-kpi-label">Requested quantity</span><strong>{qty(order.quantity, order.unit)}</strong></div>
              <div><span className="fm-kpi-label">Agreed procurement price</span><strong>{rate(order.price_paise, order.unit)}</strong></div>
            </div>
            {(order.quantity !== order.original_quantity || order.price_paise !== order.original_price_paise) && (
              <p className="fm-muted fm-small">You listed {qty(order.original_quantity, order.unit)} at {rate(order.original_price_paise, order.unit)}.</p>
            )}
          </Card>
          <Card tone="brand" label="Total estimated value" className="fm-value">
            <span className="fm-kpi-label">Total est. value</span>
            <strong className="fm-value-amount">{money(value(order.quantity, order.price_paise))}</strong>
            <span>{qty(order.quantity, order.unit)} × {rate(order.price_paise, order.unit)} · zero commission</span>
          </Card>
          <Card label="Pickup schedule">
            <div className="fm-card-head"><span className="fm-kpi-icon"><Icon name="truck" /></span><h2>Pickup schedule</h2></div>
            <p className="fm-strong">{order.pickup_at ? when(order.pickup_at) : "Procurement will confirm the pickup time"}</p>
            <p className="fm-muted">Collected from your farm gate by the Farm2Apartment team.</p>
          </Card>
          <Card label="Settlement terms">
            <div className="fm-card-head"><span className="fm-kpi-icon"><Icon name="bank" /></span><h2>Settlement terms</h2></div>
            <p className="fm-strong">Paid for produce accepted at the hub</p>
            <p className="fm-muted">Accepted quantity × agreed rate, transferred to your verified bank account once finance approves the settlement.</p>
          </Card>
          {order.adjustments.length > 0 && (
            <Card label="Adjustment requests">
              <h2>Adjustment requests</h2>
              <ul className="fm-rows">
                {order.adjustments.map((entry) => (
                  <li key={entry.id} className="fm-row-card">
                    <div>
                      <p className="fm-strong">{qty(entry.quantity, order.unit)} at {rate(entry.price_paise, order.unit)}</p>
                      <p className="fm-muted">{adjustmentReasons[entry.reason]}{entry.note ? ` · ${entry.note}` : ""}</p>
                      {entry.response && <p className="fm-small">Procurement: {entry.response}</p>}
                    </div>
                    <Chip tone={{ open: "warning", approved: "success", rejected: "danger", withdrawn: "neutral" }[entry.status] as Tone}>
                      {{ open: "Waiting", approved: "Approved", rejected: "Not approved", withdrawn: "Closed" }[entry.status]}
                    </Chip>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <ErrorLine text={error} />
          {order.stage === "new" && (
            <div className="fm-actions fm-actions--stack">
              {open && <Notice tone="warning" title="Adjustment request sent">Procurement is reviewing your request for {qty(open.quantity, order.unit)} at {rate(open.price_paise, order.unit)}. You can still accept the order as issued.</Notice>}
              <button type="button" className="fm-button fm-button--primary fm-button--block" disabled={busy || application.status !== "approved"} onClick={() => void respond("accept")}>
                <Icon name="checkCircle" size={18} />{busy ? "Saving…" : "Accept purchase order"}
              </button>
              {!open && application.status === "approved" && <Link className="fm-button fm-button--outline fm-button--block" to={`orders/${order.id}/adjust`}><Icon name="sliders" size={18} />Request adjustment</Link>}
              {declining ? (
                <Card tone="danger" label="Decline purchase order">
                  <Field label="Why are you declining?" hint="Procurement sees this reason.">
                    {(props) => <textarea {...props} rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.currentTarget.value)} />}
                  </Field>
                  <div className="fm-actions fm-actions--split">
                    <button type="button" className="fm-button fm-button--danger" disabled={busy || !reason.trim()} onClick={() => void respond("decline")}>Decline PO</button>
                    <button type="button" className="fm-button fm-button--outline" onClick={() => setDeclining(false)}>Cancel</button>
                  </div>
                </Card>
              ) : (
                <button type="button" className="fm-button fm-button--ghost-danger fm-button--block" onClick={() => setDeclining(true)}><Icon name="xCircle" size={18} />Decline PO</button>
              )}
            </div>
          )}
          {order.stage === "accepted" && <Link className="fm-button fm-button--primary fm-button--block" to={`orders/${order.id}/prepare`}><Icon name="crate" size={18} />Prepare harvest & mark ready</Link>}
          {["ready", "collected", "received", "settled"].includes(order.stage) && (
            <div className="fm-actions fm-actions--split">
              <Link className="fm-button fm-button--outline" to={`orders/${order.id}/tracking`}><Icon name="truck" size={18} />Pickup & hub delivery</Link>
              {order.received_quantity !== "0.000" && <Link className="fm-button fm-button--outline" to={`orders/${order.id}/quality`}><Icon name="scale" size={18} />QC results</Link>}
            </div>
          )}
          {order.stage === "declined" && <Notice tone="neutral" title="You declined this order">{order.response_reason}</Notice>}
        </Page>
      );
    }}</OrderGate>
  );
}

export function OrderAdjust({ id }: { id: number }) {
  const [quantity, setQuantity] = useState<number>();
  const [price, setPrice] = useState<string>();
  const [reason, setReason] = useState<Adjustment["reason"]>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = useRef<string>(undefined);
  return (
    <OrderGate id={id}>{(order) => {
      const proposed = quantity ?? Number(order.quantity);
      const proposedPaise = parseRupees(price ?? (order.price_paise / 100).toString());
      async function send() {
        if (!reason || proposedPaise === null || !(proposed > 0)) {
          setError("Choose a reason and enter a positive quantity and price.");
          return;
        }
        setBusy(true);
        setError("");
        key.current ??= crypto.randomUUID();
        try {
          await act(order.id, "adjustments", { request_key: key.current, quantity: String(proposed), price_paise: proposedPaise, reason, note });
          go(`orders/${order.id}`);
        } catch (cause) {
          setError(message(cause));
        } finally {
          setBusy(false);
        }
      }
      if (order.stage !== "new") {
        return <Page title="Request PO adjustment" back={{ to: `orders/${order.id}`, label: poNumber(order.id) }}><Notice tone="info">Adjustments can only be requested before you accept the order.</Notice></Page>;
      }
      const rupees = proposedPaise === null ? 0 : proposedPaise / 100;
      return (
        <Page title="Request PO adjustment" eyebrow={`${poNumber(order.id)} · ${order.product}`} lede="Propose an updated quantity or price to Farm2Apartment procurement." back={{ to: `orders/${order.id}`, label: poNumber(order.id) }}>
          <Card label="Quantity">
            <div className="fm-card-head"><h2>Quantity ({order.unit})</h2><span className="fm-muted">Current: {qty(order.quantity, order.unit)}</span></div>
            <Field label="Proposed quantity">{(props) => <input {...props} className="fm-big-input" type="number" min="0.001" step="any" value={proposed} onChange={(event) => setQuantity(Number(event.currentTarget.value))} />}</Field>
            <Stepper label="Adjust quantity" value={proposed} onChange={setQuantity} steps={[-50, -10, 10, 50]} unit={order.unit} min={0} />
          </Card>
          <Card label="Procurement price">
            <div className="fm-card-head"><h2>Procurement price</h2><span className="fm-muted">Current: {rate(order.price_paise, order.unit)}</span></div>
            <Field label={`Proposed price per ${order.unit} (₹)`}>{(props) => <div className="fm-prefix"><span>₹</span><input {...props} inputMode="decimal" value={price ?? (order.price_paise / 100).toString()} onChange={(event) => setPrice(event.currentTarget.value)} /></div>}</Field>
            <Stepper label="Adjust price" value={rupees} onChange={(next) => setPrice(String(next))} steps={[-2, -1, 1, 2]} unit="₹" min={0} />
          </Card>
          <fieldset className="fm-group">
            <legend>Reason for adjustment</legend>
            <div className="fm-chip-row">
              {(Object.keys(adjustmentReasons) as Array<Adjustment["reason"]>).map((key) => (
                <label key={key} className={"fm-pill" + (reason === key ? " is-selected" : "")}>
                  <input type="radio" name="reason" checked={reason === key} onChange={() => setReason(key)} />{adjustmentReasons[key]}
                </label>
              ))}
            </div>
            <Field label="Note for procurement" optional>{(props) => <textarea {...props} rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.currentTarget.value)} />}</Field>
          </fieldset>
          <Card tone="soft" label="Estimated payout summary">
            <h2>Estimated payout summary</h2>
            <Facts rows={[
              ["Current PO value", <>{money(value(order.quantity, order.price_paise))}<span className="fm-muted"> · {qty(order.quantity, order.unit)} × {rate(order.price_paise, order.unit)}</span></>],
              ["Proposed PO value", proposedPaise === null ? "—" : <>{money(value(proposed, proposedPaise))}<span className="fm-muted"> · {qty(proposed, order.unit)} × {rate(proposedPaise, order.unit)}</span></>],
            ]} />
          </Card>
          <ErrorLine text={error} />
          <button type="button" className="fm-button fm-button--primary fm-button--block" disabled={busy} onClick={() => void send()}><Icon name="send" size={18} />{busy ? "Sending…" : "Send adjustment request"}</button>
        </Page>
      );
    }}</OrderGate>
  );
}

export function OrderPrepare({ id }: { id: number }) {
  const [checks, setChecks] = useState([false, false, false]);
  const [crates, setCrates] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <OrderGate id={id}>{(order) => {
      const done = checks.filter(Boolean).length;
      async function ready() {
        setBusy(true);
        setError("");
        try {
          await act(order.id, "ready", { crates: crates ? Number(crates) : null });
        } catch (cause) {
          setError(message(cause));
        } finally {
          setBusy(false);
        }
      }
      const items = [
        [`Harvested ${qty(order.quantity, order.unit)} ${order.product}`, "Sorted and weighed at the farm"],
        ["Packed in ventilated crates", "Lined for transit, crate tags visible"],
        ["Kept in a shaded area at the farm gate", "Protected from direct sun, ready for loading"],
      ];
      return (
        <Page title="Harvest preparation" eyebrow={`${poNumber(order.id)}${order.pickup_at ? ` · pickup ${clock(order.pickup_at)}` : ""}`}
          lede="Complete the dispatch checklist before the Farm2Apartment collection vehicle arrives." back={{ to: `orders/${order.id}`, label: poNumber(order.id) }}>
          <Card tone="soft" label="Assigned harvest">
            <p className="fm-eyebrow">Assigned harvest</p>
            <h2>{order.product}{order.grade ? ` (Grade ${order.grade})` : ""}</h2>
            <div className="fm-meta"><span><Icon name="scale" size={16} />{qty(order.quantity, order.unit)}</span>{order.pickup_at && <span><Icon name="truck" size={16} />{when(order.pickup_at)}</span>}</div>
          </Card>
          {order.stage === "accepted" ? (
            <>
              <Card label="Farmer dispatch checklist">
                <div className="fm-card-head"><h2>Dispatch checklist</h2><span className="fm-muted">{done} of 3 completed</span></div>
                <ul className="fm-checks">
                  {items.map(([title, note], index) => (
                    <li key={title}>
                      <label className={checks[index] ? "is-checked" : undefined}>
                        <input type="checkbox" checked={checks[index]} onChange={() => setChecks(checks.map((entry, other) => other === index ? !entry : entry))} />
                        <span><strong>{index + 1}) {title}</strong><span className="fm-muted">{note}</span></span>
                      </label>
                    </li>
                  ))}
                </ul>
                <Field label="Number of crates" optional hint="Helps the hub plan unloading.">{(props) => <input {...props} type="number" min="1" max="999" inputMode="numeric" value={crates} onChange={(event) => setCrates(event.currentTarget.value)} />}</Field>
              </Card>
              <ErrorLine text={error} />
              <button type="button" className="fm-button fm-button--primary fm-button--block fm-button--large" disabled={busy || done < 3} onClick={() => void ready()}>
                <Icon name="checkCircle" />{busy ? "Saving…" : "Mark ready for pickup"}
              </button>
              <p className="fm-muted fm-small fm-center">Tells the procurement team and the hub that {poNumber(order.id)} is waiting at your gate.</p>
            </>
          ) : order.ready_at ? (
            <Notice tone="success" title="Marked ready for pickup">
              {when(order.ready_at)}{order.crates ? ` · ${order.crates} crates` : ""}. <Link to={`orders/${order.id}/tracking`}>Follow pickup & hub delivery</Link>
            </Notice>
          ) : <Notice tone="info">Accept the purchase order first.</Notice>}
        </Page>
      );
    }}</OrderGate>
  );
}

export function OrderTracking({ id }: { id: number }) {
  return (
    <OrderGate id={id}>{(order) => {
      const firstReceipt = order.quality.receipts[0];
      const held = Number(order.quality.held);
      const paid = order.settlements.some((row) => row.status === "paid");
      const items = [
        { title: "Purchase order accepted", detail: order.responded_at ? when(order.responded_at) : "Waiting for you", state: order.responded_at ? "done" : "current" },
        { title: "Ready at farm gate", detail: order.ready_at ? `${when(order.ready_at)}${order.crates ? ` · ${order.crates} crates` : ""}` : order.pickup_at ? `Pickup scheduled ${when(order.pickup_at)}` : "Pickup time to be confirmed", state: order.ready_at ? "done" : order.responded_at ? "current" : "upcoming" },
        { title: "Picked up at farm gate", detail: order.pickup?.picked_up_at
            ? `${when(order.pickup.picked_up_at)} · ${order.pickup.crates} crates · ${qty(order.pickup.net_weight_kg ?? 0, "kg")} loaded by ${order.pickup.driver}`
            : order.pickup ? `Driver ${order.pickup.driver} is assigned${order.pickup.arrived_at ? " and at your gate" : ""}` : "A driver collects it at the pickup time",
          state: order.pickup?.picked_up_at || firstReceipt ? "done" : order.ready_at ? "current" : "upcoming" },
        { title: "Delivered to the hub", detail: firstReceipt ? `${when(firstReceipt.created_at)} · ${qty(order.received_quantity, order.unit)} weighed in`
            : order.pickup?.hub_drop_off_at ? `${when(order.pickup.hub_drop_off_at)} · waiting for weigh-in` : "Weighed when it reaches the hub",
          state: firstReceipt ? "done" : order.pickup?.hub_drop_off_at ? "current" : "upcoming" },
        { title: "Hub quality check", detail: firstReceipt ? held > 0 ? `${qty(held, order.unit)} still being inspected` : `${qty(order.quality.accepted, order.unit)} accepted` : "Grade and weight check at the hub", state: firstReceipt ? held > 0 ? "current" : "done" : "upcoming" },
        { title: "Settlement paid", detail: paid ? "Transferred to your bank" : "After finance approves the settlement", state: paid ? "done" : firstReceipt && held === 0 ? "current" : "upcoming" },
      ] as const;
      const complete = items.filter((item) => item.state === "done").length;
      return (
        <Page title="Pickup & hub delivery" eyebrow={poNumber(order.id)} back={{ to: `orders/${order.id}`, label: poNumber(order.id) }}
          actions={<Chip tone={stageLabel[order.stage][1]}>{stageLabel[order.stage][0]}</Chip>}>
          <Card label="Fulfillment timeline">
            <div className="fm-card-head"><h2>Fulfillment timeline</h2><span className="fm-muted">{complete} of {items.length} steps complete</span></div>
            <Timeline label="Fulfillment timeline" items={[...items]} />
          </Card>
          {order.quality.receipts.length > 0 && (
            <Card label="Hub weigh-in receipts">
              <h2>Hub weigh-in</h2>
              {order.quality.receipts.map((receipt) => (
                <Facts key={receipt.id} rows={[
                  ["Receipt", `#${receipt.id} · ${when(receipt.created_at)}`],
                  ["Total weighed", qty(Number(receipt.accepted) + Number(receipt.rejected) + Number(receipt.quarantined), order.unit)],
                  ["Accepted", qty(receipt.accepted, order.unit)],
                  ...(Number(receipt.rejected) ? [["Rejected", `${qty(receipt.rejected, order.unit)} · ${receipt.rejected_reason}`] as [string, string]] : []),
                  ...(Number(receipt.quarantined) ? [["Held for inspection", `${qty(receipt.quarantined, order.unit)} · ${receipt.quarantine_reason}`] as [string, string]] : []),
                ]} />
              ))}
              <Link className="fm-link" to={`orders/${order.id}/quality`}>Quality inspection results <Icon name="forward" size={16} /></Link>
            </Card>
          )}
        </Page>
      );
    }}</OrderGate>
  );
}

export function OrderQuality({ id }: { id: number }) {
  return (
    <OrderGate id={id}>{(order) => {
      const accepted = Number(order.quality.accepted);
      const rejected = Number(order.quality.rejected);
      const held = Number(order.quality.held);
      const delivered = Number(order.received_quantity);
      const acceptance = delivered ? Math.round(accepted / delivered * 100) : 0;
      const settlement = order.settlements[0];
      const reasons = order.quality.receipts.flatMap((receipt) => [
        Number(receipt.rejected) ? `${qty(receipt.rejected, order.unit)} · ${receipt.rejected_reason}` : "",
        Number(receipt.quarantine_rejected) ? `${qty(receipt.quarantine_rejected, order.unit)} rejected after inspection · ${receipt.quarantine_reason}` : "",
      ]).filter(Boolean);
      if (!delivered) {
        return <Page title="Quality inspection results" back={{ to: `orders/${order.id}`, label: poNumber(order.id) }}><Empty title="Not inspected yet" icon="scale">Results appear after the hub weighs and checks your produce.</Empty></Page>;
      }
      return (
        <Page title="Quality inspection results" eyebrow={poNumber(order.id)} back={{ to: `orders/${order.id}`, label: poNumber(order.id) }}
          actions={<Chip tone={held ? "warning" : "success"}>{held ? "QC in progress" : "QC completed"}</Chip>}>
          <Card tone="brand" label="Payable amount" className="fm-value">
            <span className="fm-kpi-label">Payable for accepted produce</span>
            <strong className="fm-value-amount">{money(value(accepted, order.price_paise))}</strong>
            <span>{qty(accepted, order.unit)} accepted × {rate(order.price_paise, order.unit)}</span>
          </Card>
          <Card label="Weight and grade breakdown">
            <div className="fm-card-head"><h2>Weight & grade breakdown</h2><Chip tone="success">{acceptance}% accepted</Chip></div>
            <div className="fm-bar" role="img" aria-label={`${acceptance}% accepted, ${delivered ? Math.round(rejected / delivered * 100) : 0}% rejected`}>
              <span className="fm-bar-good" style={{ width: `${delivered ? accepted / delivered * 100 : 0}%` }} />
              <span className="fm-bar-held" style={{ width: `${delivered ? held / delivered * 100 : 0}%` }} />
              <span className="fm-bar-bad" style={{ width: `${delivered ? rejected / delivered * 100 : 0}%` }} />
            </div>
            <Facts rows={[
              ["Total delivered", qty(delivered, order.unit)],
              ["Accepted", qty(accepted, order.unit)],
              ...(held ? [["Held for inspection", qty(held, order.unit)] as [string, string]] : []),
              ["Rejected", qty(rejected, order.unit)],
            ]} />
            {reasons.length > 0 && <Notice tone="warning" title="Rejection reasons"><ul className="fm-list">{reasons.map((entry) => <li key={entry}>{entry}</li>)}</ul></Notice>}
          </Card>
          <div className="fm-actions fm-actions--split">
            {(rejected > 0 || held > 0) && <Link className="fm-button fm-button--outline" to={`orders/${order.id}/dispute`}><Icon name="alert" size={18} />Raise QC dispute</Link>}
            {settlement && <Link className="fm-button fm-button--primary" to={`payments/${settlement.id}`}>View settlement</Link>}
          </div>
        </Page>
      );
    }}</OrderGate>
  );
}

const disputeReasons = [
  { key: "weighbridge", label: "Weighbridge mismatch", note: "Farm-gate weight differs from the hub scale", category: "weight_dispute" },
  { key: "grade", label: "Grade downgraded", note: "Produce met the agreed grade, size and colour", category: "qc_dispute" },
  { key: "transit", label: "Transit damage", note: "Crates were damaged during pickup", category: "qc_dispute" },
] as const;

export function DisputeForm({ subject, orderId, reasons, onDone }: {
  subject: string; orderId: number; reasons: ReadonlyArray<{ key: string; label: string; note: string; category: string }>;
  onDone: (ticket: Ticket) => void;
}) {
  const [reason, setReason] = useState<string>();
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = useRef<string>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);
  async function submit() {
    const choice = reasons.find((entry) => entry.key === reason);
    if (!choice || !body.trim()) {
      setError("Choose a reason and explain what happened.");
      return;
    }
    setBusy(true);
    setError("");
    key.current ??= crypto.randomUUID();
    try {
      const ticket = await request<Ticket>(paths.tickets, { method: "POST", body: {
        request_key: key.current, category: choice.category, subject, reason: choice.label, body, order_id: orderId,
      } });
      for (const file of files) {
        try { await uploadDocument("evidence", file, { ticket_id: ticket.id }); } catch { /* the thread still opens; evidence can be re-added */ }
      }
      await reload(paths.tickets);
      onDone(ticket);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <fieldset className="fm-group">
        <legend>Select dispute reason <Chip tone="danger">Required</Chip></legend>
        <div className="fm-choice-list">
          {reasons.map((entry) => (
            <label key={entry.key} className={"fm-choice" + (reason === entry.key ? " is-selected" : "")}>
              <input type="radio" name="dispute" checked={reason === entry.key} onChange={() => setReason(entry.key)} />
              <span><strong>{entry.label}</strong><span className="fm-muted">{entry.note}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="fm-group">
        <legend>Photo evidence <span className="fm-optional">(weighment slip or produce photos, up to 4)</span></legend>
        <input ref={picker} type="file" accept="image/*,application/pdf" multiple hidden onChange={(event) => {
          const chosen = [...(event.currentTarget.files ?? [])];
          setFiles((previous) => [...previous, ...chosen].slice(0, 4));
          event.currentTarget.value = "";
        }} />
        <div className="fm-photo-grid">
          {files.map((file, index) => (
            <figure key={previews[index]} className="fm-photo">
              {file.type.startsWith("image/") ? <img className="fm-thumb" src={previews[index]} alt={`Evidence ${index + 1}`} /> : <span className="fm-file-tile"><Icon name="file" />{file.name}</span>}
              <figcaption><button type="button" className="fm-icon-button" aria-label={`Remove evidence ${index + 1}`} onClick={() => setFiles(files.filter((_, other) => other !== index))}><Icon name="trash" size={16} /></button></figcaption>
            </figure>
          ))}
          {files.length < 4 && <button type="button" className="fm-photo fm-photo--add fm-button fm-button--outline" onClick={() => picker.current?.click()}><Icon name="camera" />Add photo</button>}
        </div>
      </fieldset>
      <Field label="Explanation" hint="In English, Hindi or Telugu.">{(props) => <textarea {...props} rows={4} maxLength={1000} value={body} onChange={(event) => setBody(event.currentTarget.value)} />}</Field>
      <ErrorLine text={error} />
      <button type="button" className="fm-button fm-button--primary fm-button--block" disabled={busy} onClick={() => void submit()}><Icon name="send" size={18} />{busy ? "Submitting…" : "Submit dispute"}</button>
    </>
  );
}

export function OrderDispute({ id }: { id: number }) {
  const [done, setDone] = useState<Ticket>();
  return (
    <OrderGate id={id}>{(order) => {
      const rejected = Number(order.quality.rejected);
      if (done) {
        return (
          <Page title="Dispute submitted" back={{ to: `orders/${order.id}`, label: poNumber(order.id) }}>
            <Notice tone="success" title={`Request #${done.id} sent to operations`}>We review disputes within one working day and reply in your support thread.</Notice>
            <Link className="fm-button fm-button--primary" to={`account/support/${done.id}`}>Open the conversation</Link>
          </Page>
        );
      }
      return (
        <Page title="Dispute QC or weight deduction" eyebrow={poNumber(order.id)} lede="Tell our operations team what went wrong. Farm-gate evidence helps them re-check quickly." back={{ to: `orders/${order.id}/quality`, label: "QC results" }}>
          <Card tone="warn" label="Disputed rejection">
            <p className="fm-eyebrow">Disputed rejection</p>
            <h2>{order.product}{order.grade ? ` (Grade ${order.grade})` : ""}</h2>
            <div className="fm-tiles">
              <div><span className="fm-kpi-label">Deducted weight</span><strong>{qty(rejected, order.unit)}</strong></div>
              <div><span className="fm-kpi-label">Claim value</span><strong>{money(value(rejected, order.price_paise))}</strong></div>
              <div><span className="fm-kpi-label">Delivered</span><strong>{qty(order.received_quantity, order.unit)}</strong></div>
              <div><span className="fm-kpi-label">Accepted</span><strong>{qty(order.quality.accepted, order.unit)}</strong></div>
            </div>
          </Card>
          <DisputeForm subject={`QC dispute · ${poNumber(order.id)} · ${qty(rejected, order.unit)} ${order.product}`} orderId={order.id}
            reasons={disputeReasons} onDone={setDone} />
        </Page>
      );
    }}</OrderGate>
  );
}
