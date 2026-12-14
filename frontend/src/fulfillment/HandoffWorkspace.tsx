import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { IntakeError, intakeRequest } from "../api/intake";
import { staffError, writeStaff } from "../api/procurement";
import { formatIndiaTime } from "../campaigns/campaign";
import { formatWindow } from "../checkout/residentApi";
import useOnline from "../checkout/useOnline";
import { EmptyState, PageHead } from "../intake/presentation";
import { deliveryLine, fulfillmentLabel, type DriverStop } from "./fulfillment";

import CollectionScanner, { canScanCollectionQr } from "./CollectionScanner";

function VerifiedForm({ busy, coordinator, save }: {
  busy: boolean;
  coordinator: boolean;
  save: (body: object) => void;
}) {
  const [failed, setFailed] = useState(false);
  const [scan, setScan] = useState(false);
  const [qr, setQr] = useState("");
  const last = useRef<{ method: string; credential: string; key: string } | undefined>(undefined);
  const onScan = useCallback((value: string) => { setQr(value); setScan(false); }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (failed) {
      const proof = String(fields.get("proof") ?? "").trim();
      if (proof) save({ outcome: "failed", proof });
      return;
    }
    const method = qr ? "qr" : "pin";
    const credential = qr || String(fields.get("credential") ?? "").trim();
    if (last.current?.credential !== credential || last.current.method !== method) {
      last.current = { method, credential, key: crypto.randomUUID() };
    }
    save({ outcome: "delivered", method, credential, request_key: last.current.key });
  }

  return (
    <form onSubmit={submit}>
      {!coordinator && <label>Handoff outcome
        <select value={failed ? "failed" : "delivered"} disabled={busy} onChange={(event) => {
          setFailed(event.currentTarget.value === "failed");
          setScan(false);
          setQr("");
        }}>
          <option value="delivered">Delivered</option>
          <option value="failed">Failed</option>
        </select>
      </label>}
      {failed ? <label>Failure reason
        <textarea name="proof" rows={2} maxLength={500} required disabled={busy} />
      </label> : <>
        {qr ? <p role="status">Collection QR scanned</p> : <label>Resident&rsquo;s six-digit collection PIN
          <input name="credential" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="off" required disabled={busy} />
        </label>}
        {canScanCollectionQr && !qr && <button type="button" className="staff-outline" disabled={busy} onClick={() => setScan(!scan)}>
          {scan ? "Close camera" : "Scan collection QR"}
        </button>}
        {qr && <button type="button" className="staff-outline" disabled={busy} onClick={() => setQr("")}>Enter PIN instead</button>}
        {scan && !busy && <CollectionScanner onScan={onScan} />}
      </>}
      <button type="submit" disabled={busy}>{failed ? "Record failed handoff" : "Verify collection"}</button>
    </form>
  );
}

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

export default function HandoffWorkspace({ heading: Heading, coordinator = false, orderIds, title: customTitle, onChange }: {
  heading: "h1" | "h2";
  coordinator?: boolean;
  /** Show only these orders, e.g. one apartment's orders inside the driver app's community stop. */
  orderIds?: number[];
  title?: string;
  onChange?: () => void;
}) {
  const online = useOnline();
  const [stops, setStops] = useState<DriverStop[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const path = coordinator ? "coordinator/handoffs/" : "driver/stops/";
  const title = customTitle ?? (coordinator ? "Scheduled handoffs" : "Delivery stops");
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

  async function record(orderId: number, action: "handoff" | "drop-off", body: object, verified = false) {
    setBusy(true);
    setError("");
    try {
      const updated = await writeStaff<DriverStop>(`${path}${orderId}/${action}/`, body);
      setStops((current) => current?.map((stop) => stop.order_id === updated.order_id ? updated : stop));
      onChange?.();
    } catch (cause) {
      if (verified) {
        if (!(cause instanceof IntakeError) || cause.status === 0 || cause.status >= 500 ||
            cause.fields.code === "handoff_conflict") {
          setNeedsRefresh(true);
          await refresh();
          setError("Check the latest stop status before retrying.");
        } else {
          setError(cause.message);
        }
        return;
      }
      const message = staffError(cause);
      setError(message);
      // A mistyped PIN can simply be re-entered; other conflicts need the latest stop first.
      if (!message.includes("PIN")) setNeedsRefresh(true);
    } finally {
      setBusy(false);
    }
  }

  const shown = orderIds ? stops?.filter((stop) => orderIds.includes(stop.order_id)) : stops;
  return (
    <section className={coordinator ? "intake p5-workspace intake-card panel-section" : "intake p5-workspace"} aria-label={title}>
      <PageHead heading={Heading} eyebrow={coordinator ? undefined : "Last mile"} title={title} actions={
        <button type="button" className="staff-outline" disabled={!online || busy} onClick={() => void refresh()}>Refresh stops</button>
      }>{coordinator
        ? "Orders the driver will hand over at your apartment."
        : "Verify direct handoffs or confirm drop-off for apartment collection."}</PageHead>
      {!online && <p role="status">You’re offline. Reconnect before recording a handoff.</p>}
      {error && <p className="intake-error" role="alert">{error}</p>}
      {needsRefresh && <p>Refresh the latest stop status before trying the handoff again.</p>}
      {!stops && !error && online && <p role="status">Checking assigned stops…</p>}
      {shown?.length === 0 && (
        <EmptyState title="No stops are assigned.">{coordinator
          ? "Dispatched orders for your apartments appear here on delivery day."
          : "Stops appear here once the warehouse dispatches today’s orders. Use Refresh stops to check again."}</EmptyState>
      )}
      <div className="p5-cards">
        {shown?.map((stop) => {
          const building = stop.delivery?.handover === "lobby" || stop.delivery?.handover === "security";
          const dispatched = stop.state === "dispatched";
          const canVerify = coordinator ? building && Boolean(stop.drop_off_at) : !stop.drop_off_at;
          const disabled = !online || busy || needsRefresh;
          return (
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
              {dispatched && stop.verified_collection && <>
                {stop.drop_off_at && <p role="status">Awaiting resident pickup</p>}
                {coordinator && building && !stop.drop_off_at && <p role="status">Awaiting driver drop-off</p>}
                {!coordinator && building && !stop.drop_off_at && <button
                  type="button" className="staff-outline" disabled={disabled}
                  onClick={() => void record(stop.order_id, "drop-off", {}, true)}
                >Confirm apartment drop-off</button>}
                {canVerify && <VerifiedForm coordinator={coordinator} busy={disabled}
                  save={(body) => void record(stop.order_id, "handoff", body, true)} />}
              </>}
              {!coordinator && dispatched && !stop.verified_collection && (
                <HandoffForm busy={disabled} save={(outcome, proof, pin) =>
                  void record(stop.order_id, "handoff", { outcome, proof, ...(pin && { pin }) })} />
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
