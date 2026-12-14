import { useEffect, type ReactNode } from "react";
import type { Application, FarmerOrder } from "./api";
import { Account, BankAccounts, CropCalendar, FarmEditor, HelpCenter, Preferences, Support } from "./Account";
import Dashboard from "./Dashboard";
import Onboarding from "./Onboarding";
import { OrderAdjust, OrderDetail, OrderDispute, OrderPrepare, OrderQuality, OrderTracking, Orders } from "./Orders";
import { Earnings, SettlementBreakdown, SettlementDispute, SettlementReceipt, Settlements } from "./Payments";
import { AddProduce, EditProduce, MyProduce, SupplyHistory, VoiceSupply } from "./Produce";
import { Link, useRoute } from "./router";
import { paths, useResource } from "./store";
import { ErrorLine, Icon, Loading, type IconName } from "./ui";
import "./farmer.css";

const tabs: Array<{ to: string; label: string; icon: IconName }> = [
  { to: "", label: "Dashboard", icon: "grid" },
  { to: "produce", label: "My produce", icon: "sprout" },
  { to: "orders", label: "Orders", icon: "truck" },
  { to: "payments", label: "Payments", icon: "banknote" },
  { to: "account", label: "Account", icon: "user" },
];
const extras: Array<{ to: string; label: string; icon: IconName }> = [
  { to: "account/calendar", label: "Crop calendar", icon: "calendar" },
  { to: "account/support", label: "Support", icon: "chat" },
  { to: "account/help", label: "Help center", icon: "help" },
];

export function farmerName(application: Application) {
  const place = application.village || application.district;
  const name = application.full_name || "Farmer partner";
  return place ? `${place} · ${name}` : name;
}

function Shell({ application, route, children }: { application: Application; route: string[]; children: ReactNode }) {
  const { data: orders } = useResource<FarmerOrder[]>(paths.orders);
  const waiting = orders?.filter((order) => order.stage === "new").length ?? 0;
  const section = route[0] ?? "";
  const active = (to: string) => to === section || (to.includes("/") && route.join("/").startsWith(to));
  return (
    <div className="fm-app">
      <aside className="fm-side" aria-label="Farmer navigation">
        <div className="fm-side-head">
          <span className="fm-side-mark"><Icon name="sprout" /></span>
          <div>
            <p className="fm-side-title">Partner portal</p>
            <p className="fm-side-sub">{farmerName(application)}</p>
          </div>
        </div>
        <nav className="fm-side-nav" aria-label="Farmer sections">
          {tabs.map((tab) => (
            <Link key={tab.to} to={tab.to} aria-current={section === tab.to && !extras.some((extra) => active(extra.to)) ? "page" : undefined}>
              <Icon name={tab.icon} />{tab.label}
              {tab.to === "orders" && waiting > 0 && <span className="fm-badge" aria-label={`${waiting} new`}>{waiting}</span>}
            </Link>
          ))}
          <p className="fm-side-group">Tools</p>
          {extras.map((extra) => (
            <Link key={extra.to} to={extra.to} aria-current={active(extra.to) ? "page" : undefined}><Icon name={extra.icon} />{extra.label}</Link>
          ))}
        </nav>
        {application.status === "approved" && (
          <div className="fm-side-actions">
            <Link className="fm-button fm-button--primary" to="produce/new"><Icon name="plus" size={18} />Add produce</Link>
            <Link className="fm-button fm-button--outline" to="produce/voice"><Icon name="mic" size={18} />Speak supply</Link>
          </div>
        )}
      </aside>
      <div className="fm-main">
        <div className="fm-topbar">
          <span className="fm-side-mark"><Icon name="sprout" /></span>
          <p className="fm-topbar-name">{farmerName(application)}</p>
          <Link to="orders" className="fm-bell" aria-label={waiting ? `Purchase orders, ${waiting} waiting for you` : "Purchase orders"}>
            <Icon name="bell" />{waiting > 0 && <span className="fm-badge">{waiting}</span>}
          </Link>
        </div>
        {children}
      </div>
      <nav className="fm-tabbar" aria-label="Farmer sections">
        {tabs.map((tab) => (
          <Link key={tab.to} to={tab.to} aria-current={section === tab.to ? "page" : undefined}>
            <Icon name={tab.icon} /><span>{tab.label}</span>
            {tab.to === "orders" && waiting > 0 && <span className="fm-badge">{waiting}</span>}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function Workspace({ application, route }: { application: Application; route: string[] }) {
  const [section, first, second] = route;
  const id = Number(first);
  if (section === "produce") {
    if (first === "new") return <AddProduce application={application} />;
    if (first === "voice") return <VoiceSupply application={application} />;
    if (first === "history") return <SupplyHistory />;
    if (Number.isInteger(id) && id > 0) return <EditProduce id={id} />;
    return <MyProduce application={application} />;
  }
  if (section === "orders") {
    if (Number.isInteger(id) && id > 0) {
      if (second === "adjust") return <OrderAdjust id={id} />;
      if (second === "prepare") return <OrderPrepare id={id} />;
      if (second === "tracking") return <OrderTracking id={id} />;
      if (second === "quality") return <OrderQuality id={id} />;
      if (second === "dispute") return <OrderDispute id={id} />;
      return <OrderDetail id={id} application={application} />;
    }
    return <Orders />;
  }
  if (section === "payments") {
    if (first === "settlements") return <Settlements />;
    if (Number.isInteger(id) && id > 0) {
      if (second === "breakdown") return <SettlementBreakdown id={id} />;
      if (second === "dispute") return <SettlementDispute id={id} />;
      return <SettlementReceipt id={id} application={application} />;
    }
    return <Earnings />;
  }
  if (section === "account") {
    if (first === "farms") return <FarmEditor id={second === "new" ? undefined : Number(second)} />;
    if (first === "bank") return <BankAccounts application={application} />;
    if (first === "calendar") return <CropCalendar />;
    if (first === "preferences") return <Preferences application={application} />;
    if (first === "support") return <Support ticketId={second ? Number(second) : undefined} />;
    if (first === "help") return <HelpCenter />;
    return <Account application={application} />;
  }
  return <Dashboard application={application} />;
}

export default function FarmerApp(_props: { heading: "h1" | "h2" }) {
  const route = useRoute();
  const { data: application, error, retry } = useResource<Application>(paths.application);

  // Move focus to each new page's heading so screen readers announce the change.
  useEffect(() => {
    document.getElementById("fm-page-title")?.focus({ preventScroll: true });
  }, [route.join("/")]);

  if (!application) {
    return error ? <ErrorLine text={error} retry={() => void retry()} /> : <Loading what="your farmer account" />;
  }
  const onboarding = application.status === "returned" || application.status === "pending";
  if (onboarding) return <Onboarding application={application} route={route} />;
  return <Shell application={application} route={route}><Workspace application={application} route={route} /></Shell>;
}
