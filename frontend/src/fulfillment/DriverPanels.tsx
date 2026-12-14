import { useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, writeStaff } from "../api/procurement";
import { EmptyState } from "../intake/presentation";

interface CoordinatorHandover {
  id: number;
  apartment: string;
  driver: string;
  arrived_at: string;
  order_ids: number[];
  code_active: boolean;
  confirmed_at: string | null;
  received_by_name: string;
}

const time = (value: string) => new Date(value).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** The coordinator shows a one-time code so the driver can hand over the apartment's bags. */
export function DriverHandovers() {
  const [rows, setRows] = useState<CoordinatorHandover[]>();
  const [codes, setCodes] = useState<Record<number, { code: string; expires_at: string }>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    try { setRows(await intakeRequest<CoordinatorHandover[]>("coordinator/driver-handovers/")); } catch (cause) { setError(staffError(cause)); }
  }
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  async function show(id: number) {
    setBusy(true);
    setError("");
    try {
      const issued = await writeStaff<{ id: number; code: string; expires_at: string }>(`coordinator/driver-handovers/${id}/code/`, {});
      setCodes((previous) => ({ ...previous, [id]: issued }));
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="intake p5-workspace intake-card panel-section" aria-labelledby="driver-handovers-title">
      <div className="panel-head panel-head--split">
        <h2 id="driver-handovers-title">Driver arrivals</h2>
        <button type="button" className="staff-outline" onClick={() => void load()}>Refresh</button>
      </div>
      <p className="intake-muted">When the driver reaches your gate, show them a handover code. It confirms you received the apartment's bags.</p>
      {error && <p className="intake-error" role="alert">{error}</p>}
      {!rows && !error && <p role="status">Checking for drivers…</p>}
      {rows?.length === 0 && <EmptyState title="No driver at your gate yet.">Arrivals appear here on delivery day.</EmptyState>}
      <ul className="queue-rows">
        {rows?.map((row) => (
          <li key={row.id}>
            <span className="queue-row-text">
              <strong>{row.apartment} · {row.order_ids.length} bag{row.order_ids.length === 1 ? "" : "s"}</strong>
              <span className="intake-muted">Driver {row.driver} · arrived {time(row.arrived_at)}</span>
            </span>
            {row.confirmed_at ? <span className="intake-status intake-status--approved">Received {time(row.confirmed_at)}</span>
              : codes[row.id] ? (
                <span className="handover-code" role="status" aria-live="polite">
                  <span className="sr-only">Handover code </span><strong>{codes[row.id].code}</strong>
                  <span className="intake-muted">Valid until {time(codes[row.id].expires_at)}</span>
                  <button type="button" className="staff-outline" disabled={busy} onClick={() => void show(row.id)}>New code</button>
                </span>
              ) : <button type="button" disabled={busy} onClick={() => void show(row.id)}>Show handover code</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

interface StaffIncident {
  id: number;
  driver: string;
  kind: string;
  delay_minutes: number | null;
  apartment: string | null;
  order_id: number | null;
  description: string;
  status: "open" | "acknowledged";
  response: string;
  created_at: string;
  photos: number[];
}

const kinds: Record<string, string> = {
  gate_access: "Gate access denied", traffic: "Traffic or route delay", cold_chain: "Cold-chain alert", damaged: "Damaged crate",
  coordinator: "Coordinator unavailable", vehicle: "Vehicle problem", other: "Other",
};

/** Delays and incidents drivers report from the road. */
export function DeliveryIncidents() {
  const [rows, setRows] = useState<StaffIncident[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    try { setRows(await intakeRequest<StaffIncident[]>("staff/delivery-incidents/")); } catch (cause) { setError(staffError(cause)); }
  }
  useEffect(() => { void load(); }, []);
  async function acknowledge(event: FormEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    setBusy(true);
    try {
      await writeStaff(`staff/delivery-incidents/${id}/acknowledge/`, { response: new FormData(event.currentTarget).get("response") });
      await load();
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(false);
    }
  }
  const open = rows?.filter((row) => row.status === "open").length ?? 0;
  return (
    <section className="intake p5-workspace intake-card panel-section" aria-labelledby="incidents-title">
      <div className="panel-head panel-head--split">
        <h2 id="incidents-title">Driver incidents {rows && <span className="count-pill">{open} open</span>}</h2>
        <button type="button" className="staff-outline" onClick={() => void load()}>Refresh</button>
      </div>
      {error && <p className="intake-error" role="alert">{error}</p>}
      {rows?.length === 0 && <EmptyState title="No incidents reported." />}
      {rows?.map((row) => (
        <article key={row.id} className="intake-card intake-row" aria-label={kinds[row.kind]}>
          <div className="intake-heading">
            <h3>{kinds[row.kind] ?? row.kind} <span className="intake-byline">{row.driver}</span></h3>
            <span className={`intake-status intake-status--${row.status === "open" ? "pending" : "approved"}`}>{row.status === "open" ? "Open" : "Acknowledged"}</span>
          </div>
          <p className="intake-muted">{new Date(row.created_at).toLocaleString("en-IN")}{row.apartment ? ` · ${row.apartment}` : ""}{row.order_id ? ` · PO-${String(row.order_id).padStart(4, "0")}` : ""}{row.delay_minutes ? ` · about ${row.delay_minutes} min delay` : ""}</p>
          <p>{row.description}</p>
          {row.photos.length > 0 && <p>{row.photos.map((id, index) => <a key={id} href={`/api/v1/driver/photos/${id}/`} target="_blank" rel="noreferrer">Photo {index + 1} </a>)}</p>}
          {row.status === "open" ? (
            <form className="p5-form-pair" onSubmit={(event) => void acknowledge(event, row.id)}>
              <label>Note for the driver (optional)<input name="response" maxLength={500} disabled={busy} /></label>
              <button disabled={busy}>Acknowledge</button>
            </form>
          ) : row.response && <p className="intake-muted">Response: {row.response}</p>}
        </article>
      ))}
    </section>
  );
}

export interface PickupSummary {
  driver: string;
  driver_id: number;
  arrived_at: string | null;
  picked_up_at: string | null;
  lot_code: string | null;
  crates: number | null;
  net_weight_kg: string | null;
  hub_drop_off_at: string | null;
}

export function pickupLine(pickup: PickupSummary | null | undefined) {
  if (!pickup) return "No pickup driver assigned";
  if (pickup.hub_drop_off_at) return `${pickup.driver} dropped ${pickup.lot_code} at the hub · ${pickup.crates} crates · ${Number(pickup.net_weight_kg)} kg at the farm gate`;
  if (pickup.picked_up_at) return `${pickup.driver} collected ${pickup.crates} crates · ${Number(pickup.net_weight_kg)} kg · on the way to the hub`;
  return `${pickup.driver} is assigned${pickup.arrived_at ? " and at the farm gate" : ""}`;
}

/** Procurement chooses which driver collects an issued order from the farm. */
export function PickupDriver({ orderId, pickup, disabled, onAssigned }: {
  orderId: number; pickup: PickupSummary | null | undefined; disabled?: boolean; onAssigned: () => void;
}) {
  const [drivers, setDrivers] = useState<Array<{ id: number; name: string }>>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    intakeRequest<Array<{ id: number; name: string }>>("staff/drivers/").then(setDrivers).catch((cause) => setError(staffError(cause)));
  }, []);
  async function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await writeStaff(`staff/purchase-orders/${orderId}/driver/`, { driver_id: Number(new FormData(event.currentTarget).get("driver")) });
      onAssigned();
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="intake-group">
      <p><strong>Farm pickup</strong> · {pickupLine(pickup)}</p>
      {!pickup?.picked_up_at && !disabled && (
        <form className="p5-form-pair" onSubmit={(event) => void assign(event)} key={pickup?.driver_id ?? "none"}>
          <label>Pickup driver
            <select name="driver" required defaultValue={pickup?.driver_id ?? ""} disabled={busy || !drivers}>
              <option value="" disabled>Choose a driver</option>
              {drivers?.map((driver) => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
            </select>
          </label>
          <button disabled={busy || !drivers?.length}>{pickup ? "Change driver" : "Assign driver"}</button>
        </form>
      )}
      {error && <p className="intake-error" role="alert">{error}</p>}
    </div>
  );
}
