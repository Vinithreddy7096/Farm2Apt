import { useEffect, useState } from "react";
import { IntakeError, intakeRequest } from "../api/intake";
import useOnline from "./useOnline";
import QrCode from "../brand/QrCode";
import { campaignLabel, formatIndiaTime } from "../campaigns/campaign";
import {
  formatPaise, formatWindow, ticketStatusLabel, type OrderTracking, type ResidentOrder, type SupportTicket,
} from "./residentApi";

type OrderTab = "active" | "past" | "closed";

const stepLabel: Record<OrderTracking["steps"][number]["key"], string> = {
  confirmed: "Order confirmed",
  pick: "Picked at hub",
  pack: "Packed in crate",
  dispatch: "Out for delivery",
  delivered: "Delivered",
  failed: "Handover failed",
};

const stateLabel: Record<OrderTracking["state"], string> = {
  ready: "Confirmed",
  picked: "Picked at hub",
  packed: "Packed",
  dispatched: "Out for delivery",
  delivered: "Delivered",
  failed: "Handover failed",
};

/** Which list an order belongs in. Cancelled orders and refunds share one tab. */
export function orderTab(order: ResidentOrder): OrderTab {
  if (order.status === "cancelled" || order.tracking?.state === "failed") return "closed";
  if (order.tracking?.state === "delivered") return (order.tracking.refund_paise ?? 0) > 0 ? "closed" : "past";
  return "active";
}

function statusText(order: ResidentOrder) {
  if (order.status === "cancelled") return "Cancelled";
  return stateLabel[order.tracking?.state ?? "ready"];
}

function statusTone(order: ResidentOrder) {
  if (order.status === "cancelled" || order.tracking?.state === "failed") return "closed";
  if (order.tracking?.state === "delivered") return "done";
  return "live";
}

function itemSummary(order: ResidentOrder) {
  const names = order.items.map((item) => item.product_name);
  const count = order.items.reduce((total, item) => total + item.quantity, 0);
  return `${count} ${count === 1 ? "item" : "items"} · ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` + ${names.length - 3} more` : ""}`;
}

/** Five delivery stages from the warehouse ledger, with the time each was reached. */
export function OrderTimeline({ tracking }: { tracking: OrderTracking }) {
  const current = tracking.steps.findIndex((step) => !step.at);
  return (
    <ol className="order-timeline" aria-label="Delivery progress">
      {tracking.steps.map((step, index) => {
        const state = step.at ? (step.key === "failed" ? "failed" : "done") : index === current ? "current" : "pending";
        return (
          <li key={step.key} className={"order-step order-step--" + state} aria-current={state === "current" ? "step" : undefined}>
            <span className="order-step-dot" aria-hidden="true">{step.at ? (step.key === "failed" ? "!" : "✓") : index + 1}</span>
            <span className="order-step-text">
              <strong>{stepLabel[step.key]}</strong>
              <small>{step.at ? formatIndiaTime(step.at) : state === "current" ? "Up next" : "Pending"}</small>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The resident's pickup pass: a QR code and the 4-digit PIN the driver or security desk checks. */
export function PickupPass({ order, onOrderUpdate }: { order: ResidentOrder; onOrderUpdate: (order: ResidentOrder) => void }) {
  const [copied, setCopied] = useState(false);
  if (order.collection_available) return <CollectionPass key={order.id} orderId={order.id} onOrderUpdate={onOrderUpdate} />;
  if (!order.pickup_pin) return null;
  const pin = order.pickup_pin;
  return (
    <section className="pickup-pass" aria-labelledby={`pickup-${order.id}`}>
      <div>
        <p className="pickup-eyebrow">Gate &amp; lobby handoff</p>
        <h3 id={`pickup-${order.id}`}>Delivery pickup pass</h3>
        <p className="shop-muted">Show this to your delivery partner or the security desk when your crate arrives.</p>
        <p className="pickup-pin-label">4-digit pickup PIN</p>
        <p className="pickup-pin" aria-label={"Pickup PIN " + pin.split("").join(" ")}>{pin}</p>
        <button type="button" className="shop-outline" onClick={() => {
          void navigator.clipboard?.writeText(pin).then(() => setCopied(true), () => setCopied(false));
        }}>{copied ? "PIN copied" : "Copy PIN"}</button>
      </div>
      <QrCode text={`Farm2Apartment order #${order.id} · pickup PIN ${pin}`} label={`Pickup QR code for order ${order.id}`} />
    </section>
  );
}

interface CollectionCode {
  pin: string;
  qr_token: string;
  expires_at: string;
}

function CollectionPass({ orderId, onOrderUpdate }: { orderId: number; onOrderUpdate: (order: ResidentOrder) => void }) {
  const online = useOnline();
  const [code, setCode] = useState<CollectionCode>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(() => {
      setCode(undefined);
      setMessage("Your collection code expired. Request a new one.");
    }, Math.max(0, Date.parse(code.expires_at) - Date.now()));
    return () => clearTimeout(timer);
  }, [code]);

  useEffect(() => {
    if (!online || !code) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function checkStatus() {
      try {
        const updated = await intakeRequest<ResidentOrder>(`orders/${orderId}/`);
        if (active && !updated.collection_available) {
          setCode(undefined);
          onOrderUpdate(updated);
          return;
        }
      } catch {
        // The expiry timer still removes the code when status is unavailable.
      }
      if (active) timer = setTimeout(() => void checkStatus(), 5000);
    }
    timer = setTimeout(() => void checkStatus(), 5000);
    return () => { active = false; clearTimeout(timer); };
  }, [code, online, orderId, onOrderUpdate]);

  async function issue() {
    setBusy(true);
    setMessage("");
    try {
      setCode(await intakeRequest<CollectionCode>(`orders/${orderId}/collection-credential/`, { method: "POST", body: {} }));
    } catch (cause) {
      if (!(cause instanceof IntakeError) || cause.status === 0 || cause.status >= 500) setCode(undefined);
      const retryAt = cause instanceof IntakeError ? cause.fields.retry_at : undefined;
      setMessage(retryAt ? `Try again after ${formatIndiaTime(retryAt)} or contact support.`
        : cause instanceof Error ? cause.message : "Could not get a collection code.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="pickup-pass" aria-labelledby={`pickup-${orderId}`}>
      <div>
        <h3 id={`pickup-${orderId}`}>Collection code</h3>
        {online && code && <>
          <p>Show this PIN or QR code when you receive your order.</p>
          <p className="pickup-pin" aria-label={`Pickup PIN ${code.pin.split("").join(" ")}`}>{code.pin}</p>
          <p className="shop-muted">Expires {formatIndiaTime(code.expires_at)}</p>
        </>}
        {!online && <p role="status">Reconnect to show a collection code.</p>}
        {message && <p role="status">{message}</p>}
        <button type="button" className="shop-outline" disabled={busy || !online} onClick={() => void issue()}>
          {code ? "Generate new code" : "Show collection code"}
        </button>
      </div>
      {online && code && <QrCode text={code.qr_token} label={`Collection QR code for order ${orderId}`} />}
    </section>
  );
}

function ProgressStrip({ tracking }: { tracking: OrderTracking }) {
  const reached = tracking.steps.filter((step) => step.at).length;
  const labels = ["Confirmed", "Packed", "Out for delivery", tracking.state === "failed" ? "Failed" : "Delivered"];
  // Picked and packed share one stage on the compact strip.
  const stage = Math.max(0, Math.min(labels.length - 1, reached <= 1 ? 0 : reached <= 3 ? 1 : reached === 4 ? 2 : 3));
  return (
    <ol className="order-strip" aria-label="Delivery progress">
      {labels.map((label, index) => (
        <li key={label} className={index < stage ? "is-done" : index === stage ? "is-current" : undefined}
          aria-current={index === stage ? "step" : undefined}>{label}</li>
      ))}
    </ol>
  );
}

export function OrderCard({ order, busy, open, reorder }: {
  order: ResidentOrder;
  busy: boolean;
  open: (id: number) => void;
  reorder?: (order: ResidentOrder) => void;
}) {
  const tab = orderTab(order);
  const refund = order.tracking?.refund_paise ?? 0;
  return (
    <li className="order-card" aria-label={"Order " + order.id}>
      <div className="order-card-head">
        <div>
          <p className="order-card-title">
            <strong>Order #{order.id}</strong>
            <span className={"order-badge order-badge--" + statusTone(order)}>{statusText(order)}</span>
          </p>
          <p className="shop-muted">{formatWindow(order)} · {order.apartment_name}</p>
        </div>
        <p className="order-card-total"><small>Order total</small><strong>{formatPaise(order.total_paise)}</strong></p>
      </div>
      {tab === "active" && order.tracking && <ProgressStrip tracking={order.tracking} />}
      <p className="order-card-items">{itemSummary(order)}</p>
      {order.campaign_state && <p className="shop-muted">Group buy · {campaignLabel[order.campaign_state]}</p>}
      {refund > 0 && <p className="order-refund">{formatPaise(refund)} refunded</p>}
      <div className="order-card-actions">
        <button type="button" disabled={busy} aria-label={"View order " + order.id} onClick={() => open(order.id)}>
          {tab === "active" ? "Track order" : "View details"}
        </button>
        {reorder && tab !== "active" && (
          <button type="button" className="shop-outline" disabled={busy} onClick={() => reorder(order)}>Reorder basket</button>
        )}
      </div>
    </li>
  );
}

/** Replies from the support team, newest first, beside the order list. */
function SupportInbox({ tickets, help }: { tickets: SupportTicket[]; help: () => void }) {
  const recent = tickets.slice(0, 4);
  return (
    <aside className="orders-inbox" aria-labelledby="orders-inbox-title">
      <div className="cart-head">
        <h3 id="orders-inbox-title">Support updates</h3>
        <button type="button" className="shop-link" onClick={help}>Get help</button>
      </div>
      {recent.length === 0 ? <p className="shop-muted">Questions about an order? Raise a request and replies appear here.</p> : (
        <ul className="orders-inbox-list">
          {recent.map((ticket) => (
            <li key={ticket.id}>
              <p><strong>#{ticket.id} · {ticket.subject}</strong></p>
              <p className="shop-muted">{ticketStatusLabel[ticket.status]} · {formatIndiaTime(ticket.updated_at)}</p>
              {ticket.response && <p className="ticket-response">{ticket.response}</p>}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

export default function OrdersPage({ orders, busy, open, reorder, tickets = null, help }: {
  orders: ResidentOrder[];
  busy: boolean;
  open: (id: number) => void;
  reorder: (order: ResidentOrder) => void;
  tickets?: SupportTicket[] | null;
  help?: () => void;
}) {
  const groups: Record<OrderTab, ResidentOrder[]> = { active: [], past: [], closed: [] };
  for (const order of orders) groups[orderTab(order)].push(order);
  const [tab, setTab] = useState<OrderTab>(groups.active.length || !orders.length ? "active" : "past");
  const tabs: Array<{ id: OrderTab; label: string }> = [
    { id: "active", label: "Active" }, { id: "past", label: "Past orders" }, { id: "closed", label: "Cancelled & refunds" },
  ];
  const empty: Record<OrderTab, string> = {
    active: "No orders on their way right now.",
    past: "Delivered orders will appear here.",
    closed: "Cancelled orders and refunds will appear here.",
  };
  return (
    <section className={tickets && help ? "orders-page orders-page--inbox" : "orders-page"} aria-labelledby="orders-page-title">
      <div className="orders-main">
      <h2 id="orders-page-title" tabIndex={-1}>My orders</h2>
      <div className="shop-categories" role="group" aria-label="Order lists">
        {tabs.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>{label} ({groups[id].length})</button>
        ))}
      </div>
      {groups[tab].length === 0 ? <p className="cart-empty">{empty[tab]}</p> : (
        <ul className="order-list" aria-label={tabs.find(({ id }) => id === tab)!.label}>
          {groups[tab].map((order) => <OrderCard key={order.id} order={order} busy={busy} open={open} reorder={reorder} />)}
        </ul>
      )}
      </div>
      {tickets && help && <SupportInbox tickets={tickets} help={help} />}
    </section>
  );
}
