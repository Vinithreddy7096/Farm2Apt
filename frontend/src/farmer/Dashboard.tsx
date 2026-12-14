import { useState } from "react";
import { money, poNumber, qty, when, type Application, type FarmerOffer, type FarmerOrder, type FarmerSettlement, type Farm } from "./api";
import { Link } from "./router";
import { paths, useResource } from "./store";
import { Card, Chip, ErrorLine, Icon, Kpi, Notice, Page } from "./ui";

function welcomeKey(application: Application) {
  return `f2a-farmer-welcomed-${application.supplier_id}`;
}

function sumBy<T>(rows: T[], pick: (row: T) => number) {
  return rows.reduce((total, row) => total + pick(row), 0);
}

export function kgTotal(rows: Array<{ quantity: string; unit: string }>) {
  return sumBy(rows.filter((row) => row.unit === "kg"), (row) => Number(row.quantity));
}

export default function Dashboard({ application }: { application: Application }) {
  const offers = useResource<FarmerOffer[]>(paths.offers);
  const orders = useResource<FarmerOrder[]>(paths.orders);
  const settlements = useResource<FarmerSettlement[]>(paths.settlements);
  const farms = useResource<Farm[]>(paths.farms);
  const [welcomed, setWelcomed] = useState(() => {
    try { return localStorage.getItem(welcomeKey(application)) === "1"; } catch { return true; }
  });
  function dismiss() {
    try { localStorage.setItem(welcomeKey(application), "1"); } catch { /* private browsing */ }
    setWelcomed(true);
  }

  const listed = (offers.data ?? []).filter((offer) => ["submitted", "reviewed"].includes(offer.state) && !offer.purchase_order_id);
  const all = orders.data ?? [];
  const waiting = all.filter((order) => order.stage === "new");
  const active = all.filter((order) => ["accepted", "ready", "collected", "received"].includes(order.stage));
  const supplied = sumBy(all, (order) => order.unit === "kg" ? Number(order.quality.accepted) : 0);
  const pending = sumBy((settlements.data ?? []).filter((row) => row.status !== "paid"), (row) => row.total_paise);
  const paid = sumBy((settlements.data ?? []).filter((row) => row.status === "paid"), (row) => row.total_paise);
  const upcoming = all
    .filter((order) => order.pickup_at && ["new", "accepted", "ready"].includes(order.stage))
    .sort((a, b) => a.pickup_at!.localeCompare(b.pickup_at!))[0];
  const farm = farms.data?.[0];
  const error = offers.error || orders.error || settlements.error;
  const approved = application.status === "approved";

  return (
    <Page title="Dashboard" eyebrow={application.full_name ? `Namaste, ${application.full_name.split(" ")[0]}` : "Farmer partner"} wide>
      {approved && !welcomed && (
        <Card tone="brand" className="fm-welcome" label="Verified partner">
          <Chip tone="brand" icon="shield">Verified partner</Chip>
          <h2>Welcome, {application.full_name || "partner"}!</h2>
          <p>{farm ? `${farm.name} is approved` : "Your farm is approved"} to supply Farm2Apartment. Company purchase orders and direct bank payouts are now active.</p>
          <button type="button" className="fm-button fm-button--light" onClick={dismiss}>Got it</button>
        </Card>
      )}
      {application.status === "suspended" && (
        <Notice tone="danger" title="Your supplier account is paused">
          You can still see orders and payments, but cannot list produce or accept new purchase orders. Contact support to resolve this.
        </Notice>
      )}
      {waiting.length > 0 && (
        <Link to={waiting.length === 1 ? `orders/${waiting[0].id}` : "orders"} className="fm-alert-card">
          <span className="fm-alert-icon"><Icon name="alert" /></span>
          <span>
            <Chip tone="warning">New purchase order{waiting.length > 1 ? "s" : ""}</Chip>
            <strong>{waiting.length === 1
              ? `${poNumber(waiting[0].id)} · ${qty(waiting[0].quantity, waiting[0].unit)} ${waiting[0].product}`
              : `${waiting.length} purchase orders are waiting for your answer`}</strong>
            <span className="fm-muted">Review and accept or decline</span>
          </span>
          <Icon name="chevron" />
        </Link>
      )}
      {approved && (
        <div className="fm-quick">
          <Link className="fm-button fm-button--primary fm-button--large" to="produce/new"><Icon name="plus" />Add produce</Link>
          <Link className="fm-button fm-button--outline fm-button--large" to="produce/voice"><Icon name="mic" />Speak supply</Link>
        </div>
      )}
      <ErrorLine text={error} retry={() => { void offers.retry(); void orders.retry(); void settlements.retry(); }} />
      <div className="fm-kpis">
        <Kpi label="Available produce" icon="crate" value={offers.data ? qty(kgTotal(listed), "kg") : "…"}
          note={listed.length ? `${listed.length} lot${listed.length === 1 ? "" : "s"} listed for pickup` : "Nothing listed"} tone="brand" to="produce" />
        <Kpi label="Active company POs" icon="file" value={orders.data ? active.length : "…"}
          note={waiting.length ? `${waiting.length} waiting for you` : "Confirmed orders"} tone="warn" to="orders" />
        <Kpi label="Total supplied" icon="truck" value={orders.data ? qty(supplied, "kg") : "…"} note="Accepted at the hub" to="orders" />
        <Kpi label="Pending payments" icon="clock" value={settlements.data ? money(pending) : "…"} note="Being processed" tone="warn" to="payments/settlements" />
        <Kpi label="Completed payments" icon="banknote" value={settlements.data ? money(paid) : "…"} note="Settled to your bank" tone="accent" to="payments" />
      </div>
      <Card label="Upcoming harvest and pickup" className="fm-upcoming">
        <div className="fm-card-head">
          <span className="fm-kpi-icon fm-kpi-icon--brand"><Icon name="calendar" /></span>
          <div><h2>Upcoming harvest & pickup</h2><p className="fm-muted">Next scheduled collection</p></div>
          {upcoming && <Chip tone={upcoming.stage === "new" ? "warning" : "success"}>{upcoming.stage === "new" ? "Awaiting your answer" : "Confirmed"}</Chip>}
        </div>
        {upcoming ? (
          <div className="fm-inset">
            <p className="fm-strong">{when(upcoming.pickup_at!)} pickup{farm ? ` at ${farm.name}` : ""}</p>
            <div className="fm-meta">
              <span><Icon name="file" size={16} />{poNumber(upcoming.id)}</span>
              <span><Icon name="scale" size={16} />{qty(upcoming.quantity, upcoming.unit)} {upcoming.product}</span>
            </div>
            <Link to={`orders/${upcoming.id}`} className="fm-link">View PO details <Icon name="forward" size={16} /></Link>
          </div>
        ) : (
          <p className="fm-muted">No pickups scheduled. When procurement issues a purchase order with a pickup time, it appears here.</p>
        )}
      </Card>
    </Page>
  );
}
