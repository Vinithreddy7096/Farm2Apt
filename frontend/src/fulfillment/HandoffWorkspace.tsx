import { useCallback, useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, writeStaff } from "../api/procurement";
import { formatIndiaTime } from "../campaigns/campaign";
import { formatWindow } from "../checkout/residentApi";
import useOnline from "../checkout/useOnline";
import { EmptyState, PageHead } from "../intake/presentation";
import { deliveryLine, fulfillmentLabel, type DriverStop } from "./fulfillment";

function HandoffForm({ busy, save }: {
  busy: boolean;
  save: (outcome: string, proof: string, pin: string) => void;
}) {
  const [outcome, setOutcome] = useState("delivered");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const proof = String(fields.get("proof")).trim();
    const pin = outcome === "delivered" ? String(fields.get("pin") ?? "").trim() : "";
    if (proof) save(outcome, proof, pin);
  }

  return (
    <form onSubmit={submit}>
      <label>Handoff outcome
        <select value={outcome} disabled={busy} onChange={(event) => setOutcome(event.currentTarget.value)}>
          <option value="delivered">Delivered</option>
          <option value="failed">Failed</option>
        </select>
      </label>
      <label>{outcome === "failed" ? "Failure reason" : "Handoff proof"}
        <textarea name="proof" rows={2} maxLength={500} required disabled={busy} />
      </label>
      {outcome === "delivered" && (
        <label>Resident&rsquo;s pickup PIN (optional)
          <input name="pin" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="off" disabled={busy} />
        </label>
      )}
      <button type="submit" disabled={busy}>Record handoff</button>
    </form>
  );
}

export default function HandoffWorkspace({ heading: Heading, coordinator = false }: {
  heading: "h1" | "h2";
  coordinator?: boolean;
}) {
  const online = useOnline();
  const [stops, setStops] = useState<DriverStop[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const path = coordinator ? "coordinator/handoffs/" : "driver/stops/";
  const title = coordinator ? "Scheduled handoffs" : "Delivery stops";
  const StopHeading = Heading === "h1" ? "h2" : "h3";

  const refresh = useCallback(async () => {
    setError("");
    try {
      const result = await intakeRequest<{ stops: DriverStop[] }>(path);
      setStops(result.stops);
      setNeedsRefresh(false);
    } catch (cause) {
      setError(staffError(cause));
    }
  }, [path]);

  useEffect(() => { if (online) void refresh(); }, [online, refresh]);

  async function record(orderId: number, outcome: string, proof: string, pin = "") {
    setBusy(true);
    setError("");
    try {
      const updated = await writeStaff<DriverStop>(path + orderId + "/handoff/", { outcome, proof, ...(pin && { pin }) });
      setStops((current) => current?.map((stop) => stop.order_id === updated.order_id ? updated : stop));
    } catch (cause) {
      const message = staffError(cause);
      setError(message);
      // A mistyped PIN can simply be re-entered; other conflicts need the latest stop first.
      if (!message.includes("PIN")) setNeedsRefresh(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={coordinator ? "intake p5-workspace intake-card panel-section" : "intake p5-workspace"} aria-label={title}>
      <PageHead heading={Heading} eyebrow={coordinator ? undefined : "Last mile"} title={title} actions={
        <button type="button" className="staff-outline" disabled={!online || busy} onClick={() => void refresh()}>Refresh stops</button>
      }>{coordinator
        ? "Orders the driver will hand over at your apartment."
        : "Hand each household’s order over, confirm the pickup PIN and record proof."}</PageHead>
      {!online && <p role="status">You’re offline. Reconnect before recording a handoff.</p>}
      {error && <p className="intake-error" role="alert">{error}</p>}
      {needsRefresh && <p>Refresh the latest stop status before trying the handoff again.</p>}
      {!stops && !error && online && <p role="status">Checking assigned stops…</p>}
      {stops?.length === 0 && (
        <EmptyState title="No stops are assigned.">{coordinator
          ? "Dispatched orders for your apartments appear here on delivery day."
          : "Stops appear here once the warehouse dispatches today’s orders. Use Refresh stops to check again."}</EmptyState>
      )}
      <div className="p5-cards">
        {stops?.map((stop) => (
          <article className="intake-card p5-stop" key={stop.order_id}>
            <div className="p5-card-heading">
              <StopHeading>{stop.apartment_name}</StopHeading>
              <span className="intake-status" role="status">{fulfillmentLabel[stop.state]}</span>
            </div>
            <p className="intake-muted">Order #{stop.order_id} · {formatWindow(stop)}</p>
            {stop.delivery && <p className="p5-handover"><strong>Handover</strong> {deliveryLine(stop.delivery)}</p>}
            <ul className="p5-rows">
              {stop.items.map((item, index) => (
                <li key={index}>{item.quantity} × {item.product_name} · {item.name}</li>
              ))}
            </ul>
            {stop.handoff_at && <p>Recorded {formatIndiaTime(stop.handoff_at)}</p>}
            {!coordinator && stop.state === "dispatched" && (
              <HandoffForm busy={!online || busy || needsRefresh} save={(outcome, proof, pin) => void record(stop.order_id, outcome, proof, pin)} />
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
