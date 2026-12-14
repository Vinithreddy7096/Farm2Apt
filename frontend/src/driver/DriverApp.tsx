import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import useOnline from "../checkout/useOnline";
import { request } from "../farmer/api";
import { Link, RouteBaseProvider, useRoute } from "../farmer/router";
import { reload, store, useResource } from "../farmer/store";
import { Card, Chip, Empty, ErrorLine, Facts, Field, Icon, Loading, Page, Tabs, type IconName } from "../farmer/ui";
import "../farmer/farmer.css";
import { clock, directions, message, slot, tasksPath, type Community, type History, type Pickup, type Tasks } from "./api";
import { refreshTasks, useTasks } from "./data";
import { CommunityStop, IncidentReport, PickupDetail, PickupHub, PickupProof } from "./Stops";
import "./driver.css";

const tabs: Array<{ to: string; label: string; icon: IconName }> = [
  { to: "", label: "Tasks", icon: "file" },
  { to: "route", label: "Route", icon: "pin" },
  { to: "manifest", label: "Manifest", icon: "crate" },
  { to: "history", label: "History", icon: "history" },
];

function initials(name: string) {
  return name.split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("") || "D";
}

interface Task {
  key: string;
  title: string;
  to: string;
  state: "done" | "active" | "upcoming";
  meta: Array<[IconName, string]>;
  reference?: string;
  when?: string;
  action?: string;
}

/** The day's work in the order a driver does it: farm pickups, hub drop-offs, loading, then community drops. */
export function buildTasks(data: Tasks): Task[] {
  const tasks: Task[] = [];
  const farm = (pickup: Pickup) => pickup.farmer.farm?.village || pickup.farmer.village;
  for (const pickup of data.pickups.filter((entry) => entry.status === "assigned" || entry.status === "arrived")) {
    tasks.push({
      key: "pickup-" + pickup.order_id, to: `pickups/${pickup.order_id}`, state: "upcoming",
      title: `Farmer pickup – ${pickup.farmer.name}${farm(pickup) ? `, ${farm(pickup)}` : ""}`,
      reference: `PO-${String(pickup.order_id).padStart(4, "0")}`, when: pickup.pickup_at ? clock(pickup.pickup_at) : undefined,
      meta: [["leaf", `${Number(pickup.quantity).toLocaleString("en-IN")} ${pickup.unit} ${pickup.product}`], ...(pickup.expected_crates ? [["crate", `${pickup.expected_crates} crates`] as [IconName, string]] : [])],
      action: pickup.status === "arrived" ? "Record pickup proof" : "Start pickup",
    });
  }
  for (const pickup of data.pickups.filter((entry) => entry.status === "picked_up")) {
    tasks.push({
      key: "hub-" + pickup.order_id, to: `pickups/${pickup.order_id}/hub`, state: "upcoming",
      title: `Collection hub drop-off${data.hub ? ` – ${data.hub}` : ""}`, reference: pickup.lot_code ?? undefined,
      meta: [["crate", `${pickup.crates} crates`], ["scale", `${Number(pickup.net_weight_kg)} kg`]], action: "Drop off at hub",
    });
  }
  const unloaded = data.communities.reduce((sum, group) => sum + group.orders.filter((entry) => !entry.loaded).length, 0);
  const bags = data.communities.reduce((sum, group) => sum + group.orders.length, 0);
  if (bags > 0) {
    tasks.push({
      key: "manifest", to: "manifest", state: unloaded ? "upcoming" : "done", title: "Outbound manifest load",
      meta: [["crate", `${bags} household bag${bags === 1 ? "" : "s"}`], ["users", `${data.communities.length} communities`]],
      action: "Check the load",
    });
  }
  for (const group of data.communities) {
    const done = Boolean(group.handover?.proof_at);
    tasks.push({
      key: "community-" + group.apartment_id, to: `communities/${group.apartment_id}`, state: done ? "done" : "upcoming",
      title: `Community drop – ${group.name}${group.locality ? `, ${group.locality}` : ""}`,
      when: group.starts_at ? clock(group.starts_at) : undefined,
      meta: [["crate", `${group.bags} bag${group.bags === 1 ? "" : "s"}`]], action: group.handover?.confirmed_at ? "Finish proof of delivery" : "Open stop",
    });
  }
  const next = tasks.find((task) => task.state === "upcoming");
  if (next) next.state = "active";
  return tasks;
}

function TaskList() {
  const { data, error, retry } = useTasks();
  if (!data) {
    return (
      <Page title="Today's tasks" wide>
        {error ? <ErrorLine text={error} retry={() => void retry()} /> : <Loading what="today's tasks" />}
      </Page>
    );
  }
  const tasks = buildTasks(data);
  const done = data.done_today.pickups + data.done_today.handovers + tasks.filter((task) => task.state === "done" && task.key === "manifest").length;
  const total = done + tasks.filter((task) => task.state !== "done").length;
  return (
    <Page title="Today's tasks" wide>
      <Card label="Driver" className="dr-driver">
        <span className="fm-avatar" aria-hidden="true">{initials(data.driver.name)}</span>
        <div>
          <p className="fm-strong dr-driver-name">{data.driver.name}</p>
          <p className="fm-muted"><Icon name="truck" size={16} /> {data.driver.vehicle_number || <Link to="vehicle">Add your vehicle</Link>}{data.driver.vehicle_type ? ` · ${data.driver.vehicle_type}` : ""}</p>
        </div>
        {data.hub && <Chip tone="brand">{data.hub}</Chip>}
      </Card>
      <Card label="Today's progress">
        <div className="fm-card-head"><h2>Today's progress</h2><span className="fm-muted">{done} of {total} tasks completed</span></div>
        <div className="dr-progress" role="progressbar" aria-label="Tasks completed" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <span style={{ width: `${total ? done / total * 100 : 0}%` }} />
        </div>
      </Card>
      <div className="fm-section-head"><h2>Assigned tasks</h2><span className="fm-muted">{tasks.length} total</span></div>
      {tasks.length === 0 && <Empty title="No tasks assigned yet" icon="truck">Farm pickups and dispatched deliveries appear here once operations assigns them to you.</Empty>}
      <ol className="dr-tasks">
        {tasks.map((task) => (
          <li key={task.key}>
            <Link to={task.to} className={`dr-task dr-task--${task.state}`}>
              <span className="dr-task-top">
                <Chip tone={task.state === "done" ? "success" : task.state === "active" ? "warning" : "neutral"} icon={task.state === "done" ? "checkCircle" : undefined}>
                  {task.state === "done" ? "Completed" : task.state === "active" ? "Active now" : "Upcoming"}
                </Chip>
                <span className="fm-muted">{task.when ? `Due ${task.when}` : task.reference}</span>
              </span>
              <span className="dr-task-title">{task.title}</span>
              <span className="dr-meta">{task.meta.map(([icon, text]) => <span key={text}><Icon name={icon} size={14} />{text}</span>)}</span>
              {task.state === "active" && <span className="fm-button fm-button--primary">{task.action}<Icon name="forward" size={18} /></span>}
            </Link>
          </li>
        ))}
      </ol>
      <Link className="fm-link" to="incident"><Icon name="alert" size={16} />Report a delay or incident</Link>
    </Page>
  );
}

function RoutePage() {
  const { data, error, retry } = useTasks();
  if (!data) return error ? <ErrorLine text={error} retry={() => void retry()} /> : <Loading what="your route" />;
  const stops: Array<{ key: string; title: string; detail: string; time: string; to: string; done: boolean; maps: string }> = [];
  for (const pickup of data.pickups) {
    const farm = pickup.farmer.farm;
    stops.push({
      key: "farm-" + pickup.order_id, title: farm?.name || `${pickup.farmer.name}'s farm`, detail: farm?.village || pickup.farmer.village || "Farm gate",
      time: pickup.pickup_at ? clock(pickup.pickup_at) : "", to: `pickups/${pickup.order_id}`, done: pickup.status === "picked_up" || pickup.status === "at_hub",
      maps: directions({ latitude: farm?.latitude, longitude: farm?.longitude, query: `${farm?.village || pickup.farmer.village}` }),
    });
  }
  if (data.pickups.length) {
    stops.push({ key: "hub", title: data.hub || "Collection hub", detail: "Drop-off & dispatch", time: "", to: data.pickups[0] ? `pickups/${data.pickups[0].order_id}/hub` : "",
      done: data.pickups.every((pickup) => pickup.status === "at_hub"), maps: directions({ query: data.hub }) });
  }
  for (const group of data.communities) {
    stops.push({ key: "community-" + group.apartment_id, title: group.name, detail: [group.locality, group.city].filter(Boolean).join(", "),
      time: group.starts_at ? clock(group.starts_at) : "", to: `communities/${group.apartment_id}`, done: Boolean(group.handover?.proof_at),
      maps: directions({ query: [group.name, group.locality, group.city].filter(Boolean).join(", ") }) });
  }
  const next = stops.find((stop) => !stop.done);
  return (
    <Page title="Route" lede="Your stops for today in driving order." wide
      actions={next && <a className="fm-button fm-button--primary" href={next.maps} target="_blank" rel="noreferrer"><Icon name="locate" size={18} />Navigate to next stop</a>}>
      {stops.length === 0 && <Empty title="No stops today" icon="pin" />}
      <ol className="dr-stops" aria-label="Ordered stop list">
        {stops.map((stop, index) => (
          <li key={stop.key} className={stop.done ? "is-done" : stop === next ? "is-current" : undefined}>
            <span className="dr-stop-dot" aria-hidden="true">{stop.done ? <Icon name="check" size={14} /> : index + 1}</span>
            <div className="dr-stop-body">
              <p className="fm-eyebrow">Stop {index + 1} · {stop.done ? "Completed" : stop === next ? "Current" : "Next"}{stop.time ? ` · ${stop.time}` : ""}</p>
              <Link to={stop.to} className="dr-stop-title">{stop.title}</Link>
              <p className="fm-muted">{stop.detail}</p>
            </div>
            <a className="fm-icon-button dr-maps" href={stop.maps} target="_blank" rel="noreferrer" aria-label={`Directions to ${stop.title}`}><Icon name="locate" size={18} /></a>
          </li>
        ))}
      </ol>
    </Page>
  );
}

function Manifest() {
  const { data, error, retry } = useTasks();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  if (!data) return error ? <ErrorLine text={error} retry={() => void retry()} /> : <Loading what="your manifest" />;
  const all = data.communities.flatMap((group) => group.orders);
  const loaded = all.filter((entry) => entry.loaded).length;
  async function load(groups: Community[]) {
    setBusy(true);
    setProblem("");
    try {
      const result = await request<{ communities: Community[] }>("driver/manifest/load/", {
        method: "POST", body: { order_ids: groups.flatMap((group) => group.orders.filter((entry) => !entry.loaded).map((entry) => entry.order_id)) },
      });
      store(tasksPath, { ...data!, communities: result.communities });
    } catch (cause) {
      setProblem(message(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Page title="Outbound manifest" eyebrow={data.driver.vehicle_number || "Today's load"} lede="Check every household bag is on the van before you leave the hub." wide>
      <div className="fm-kpis fm-kpis--3">
        <div className="fm-kpi"><span className="fm-kpi-label">Total load</span><span className="fm-kpi-value">{all.length} bags</span><span className="fm-kpi-note">{data.communities.length} communities</span></div>
        <div className="fm-kpi"><span className="fm-kpi-label">Loaded</span><span className="fm-kpi-value">{loaded} / {all.length}</span><span className="fm-kpi-note">bags checked</span></div>
        <div className="fm-kpi"><span className="fm-kpi-label">Vehicle</span><span className="fm-kpi-value fm-kpi-value--sm">{data.driver.vehicle_number || "Not set"}</span><span className="fm-kpi-note">{data.driver.vehicle_type}</span></div>
      </div>
      <div className="dr-progress" role="progressbar" aria-label="Bags loaded" aria-valuemin={0} aria-valuemax={all.length} aria-valuenow={loaded}><span style={{ width: `${all.length ? loaded / all.length * 100 : 0}%` }} /></div>
      {data.communities.length === 0 && <Empty title="Nothing to load" icon="crate">Orders appear here once the warehouse dispatches them to you.</Empty>}
      <div className="fm-card-grid">
        {data.communities.map((group) => {
          const count = group.orders.filter((entry) => entry.loaded).length;
          const complete = count === group.orders.length;
          return (
            <Card key={group.apartment_id} label={group.name}>
              <div className="fm-po-head"><div><p className="fm-strong">{group.name}</p><p className="fm-muted">{group.locality} · {slot(group.starts_at, group.ends_at)}</p></div>
                <Chip tone={complete ? "success" : "warning"}>{complete ? "Loaded" : "Pending"} {count}/{group.orders.length}</Chip></div>
              <ul className="dr-bags">{group.orders.map((entry) => <li key={entry.order_id}><Icon name={entry.loaded ? "checkCircle" : "crate"} size={16} />Order #{entry.order_id} · {entry.items} item{entry.items === 1 ? "" : "s"}{entry.handover !== "doorstep" ? ` · ${entry.handover}` : ""}</li>)}</ul>
              {!complete && <button type="button" className="fm-button fm-button--outline" disabled={busy} onClick={() => void load([group])}>Mark {group.name} loaded</button>}
            </Card>
          );
        })}
      </div>
      <ErrorLine text={problem} />
      {loaded < all.length && <button type="button" className="fm-button fm-button--primary fm-button--block" disabled={busy} onClick={() => void load(data.communities)}><Icon name="checkCircle" size={18} />Confirm all bags loaded</button>}
    </Page>
  );
}

function HistoryPage() {
  const { data, error, retry } = useResource<History>("driver/history/");
  const [filter, setFilter] = useState<"all" | "pickups" | "drops">("all");
  useEffect(() => { void reload("driver/history/"); }, []);
  if (!data) return error ? <ErrorLine text={error} retry={() => void retry()} /> : <Loading what="your history" />;
  const shown = data.entries.filter((entry) => filter === "all" || (filter === "pickups" ? ["pickup", "hub"].includes(entry.kind) : ["community", "order"].includes(entry.kind)));
  return (
    <Page title="Delivery history" wide>
      <Card tone="brand" label="This week's performance" className="dr-week">
        <p className="fm-kpi-label">This week</p>
        <div className="dr-week-stats">
          <div><strong>{data.trips}</strong><span>Trips completed</span></div>
          <div><strong>{data.on_time_rate === null ? "—" : `${data.on_time_rate}%`}</strong><span>On-time handoffs</span></div>
          <div><strong>{Number(data.kg_hauled).toLocaleString("en-IN")} kg</strong><span>Hauled from farms</span></div>
        </div>
      </Card>
      <Tabs label="Filter history" value={filter} onChange={setFilter} options={[{ value: "all", label: "All trips" }, { value: "pickups", label: "Farmer pickups" }, { value: "drops", label: "Community drops" }]} />
      {shown.length === 0 && <Empty title="Nothing here yet" icon="history" />}
      <ul className="fm-rows">
        {shown.map((entry, index) => (
          <li key={index} className="fm-row-card">
            <div>
              <p className="fm-muted">{new Date(entry.at).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</p>
              <p className="fm-strong">{entry.title}</p>
              <p className="fm-muted">{entry.detail}</p>
            </div>
            <span className="fm-chip-col">
              <Chip tone={entry.status === "failed" ? "danger" : "success"}>{entry.status === "failed" ? "Failed" : entry.kind === "pickup" || entry.kind === "hub" ? "Completed" : "Delivered"}</Chip>
              {entry.kg && <span className="fm-strong">{Number(entry.kg).toLocaleString("en-IN")} kg</span>}
            </span>
          </li>
        ))}
      </ul>
    </Page>
  );
}

function Vehicle() {
  const { data } = useTasks();
  const [values, setValues] = useState<{ vehicle_number: string; vehicle_type: string }>();
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState("");
  const current = values ?? { vehicle_number: data?.driver.vehicle_number ?? "", vehicle_type: data?.driver.vehicle_type ?? "" };
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem("");
    try {
      await request("driver/profile/", { method: "PATCH", body: current });
      await refreshTasks();
      setSaved(true);
    } catch (cause) {
      setProblem(message(cause));
    }
  }
  return (
    <Page title="Your vehicle" back={{ to: "", label: "Tasks" }}>
      <form className="fm-form" onSubmit={save}>
        <Field label="Registration number" hint="As on the number plate, e.g. TS 07 UB 4412">{(props) => <input {...props} maxLength={20} value={current.vehicle_number} onChange={(event) => setValues({ ...current, vehicle_number: event.currentTarget.value })} />}</Field>
        <Field label="Vehicle type" optional>{(props) => <input {...props} maxLength={40} placeholder="e.g. Insulated van" value={current.vehicle_type} onChange={(event) => setValues({ ...current, vehicle_type: event.currentTarget.value })} />}</Field>
        <ErrorLine text={problem} />
        {saved && <p className="fm-success-line" role="status"><Icon name="checkCircle" size={18} />Vehicle saved.</p>}
        <button type="submit" className="fm-button fm-button--primary">Save vehicle</button>
      </form>
      <Facts rows={[["Shown to", "Hub staff at gate check-in"]]} />
    </Page>
  );
}

function Shell({ route, children }: { route: string[]; children: ReactNode }) {
  const online = useOnline();
  const section = ["route", "manifest", "history"].includes(route[0] ?? "") ? route[0] : "";
  return (
    <div className="fm-app">
      <aside className="fm-side" aria-label="Driver navigation">
        <div className="fm-side-head">
          <span className="fm-side-mark"><Icon name="truck" /></span>
          <div><p className="fm-side-title">Farm2Apartment Driver</p><p className="fm-side-sub">{online ? "Online" : "Offline"}</p></div>
        </div>
        <nav className="fm-side-nav" aria-label="Driver sections">
          {tabs.map((tab) => <Link key={tab.to} to={tab.to} aria-current={section === tab.to ? "page" : undefined}><Icon name={tab.icon} />{tab.label}</Link>)}
        </nav>
        <div className="fm-side-actions"><Link className="fm-button fm-button--outline" to="incident"><Icon name="alert" size={18} />Report incident</Link></div>
      </aside>
      <div className="fm-main">
        <div className="fm-topbar">
          <span className="fm-side-mark"><Icon name="truck" /></span>
          <p className="fm-topbar-name">Farm2Apartment Driver</p>
          <Chip tone={online ? "success" : "danger"}>{online ? "Online" : "Offline"}</Chip>
        </div>
        {!online && <p className="fm-error" role="status"><Icon name="alert" size={18} /><span>You're offline. Updates are saved when you reconnect and try again.</span></p>}
        {children}
      </div>
      <nav className="fm-tabbar dr-tabbar" aria-label="Driver sections">
        {tabs.map((tab) => <Link key={tab.to} to={tab.to} aria-current={section === tab.to ? "page" : undefined}><Icon name={tab.icon} /><span>{tab.label}</span></Link>)}
      </nav>
    </div>
  );
}

function Screen({ route }: { route: string[] }) {
  const [section, first, second] = route;
  const id = Number(first);
  if (section === "route") return <RoutePage />;
  if (section === "manifest") return <Manifest />;
  if (section === "history") return <HistoryPage />;
  if (section === "vehicle") return <Vehicle />;
  if (section === "incident") return <IncidentReport />;
  if (section === "pickups" && id > 0) {
    if (second === "proof") return <PickupProof id={id} />;
    if (second === "hub") return <PickupHub id={id} />;
    return <PickupDetail id={id} />;
  }
  if (section === "communities" && id > 0) return <CommunityStop id={id} />;
  return <TaskList />;
}

function Routed() {
  const route = useRoute();
  useEffect(() => {
    document.getElementById("fm-page-title")?.focus({ preventScroll: true });
  }, [route.join("/")]);
  return <Shell route={route}><Screen route={route} /></Shell>;
}

export default function DriverApp(_props: { heading: "h1" | "h2" }) {
  return <RouteBaseProvider value="/workspaces/driver"><Routed /></RouteBaseProvider>;
}
