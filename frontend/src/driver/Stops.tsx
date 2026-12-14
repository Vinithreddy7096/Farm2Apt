import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { request } from "../farmer/api";
import { go, Link } from "../farmer/router";
import { reload, store } from "../farmer/store";
import { Card, Chip, Empty, ErrorLine, Facts, Field, Icon, Loading, Notice, Page, type IconName } from "../farmer/ui";
import HandoffWorkspace from "../fulfillment/HandoffWorkspace";
import { clock, directions, message, photoUrl, slot, tasksPath, upload, type Community, type Pickup } from "./api";
import { refreshTasks, useTasks } from "./data";

function poNumber(id: number) {
  return `PO-${String(id).padStart(4, "0")}`;
}

function usePickup(id: number) {
  const { data, error, retry } = useTasks();
  return { pickup: data?.pickups.find((entry) => entry.order_id === id), data, error, retry };
}

function Gate({ id, children }: { id: number; children: (pickup: Pickup, hub: string) => ReactNode }) {
  const { pickup, data, error, retry } = usePickup(id);
  if (!data) return error ? <ErrorLine text={error} retry={() => void retry()} /> : <Loading what="this pickup" />;
  if (!pickup) {
    return (
      <Page title="Pickup complete" back={{ to: "", label: "Tasks" }}>
        <Empty title="This pickup is no longer on your list" icon="checkCircle">It was dropped at the hub or reassigned. See History for completed trips.</Empty>
      </Page>
    );
  }
  return <>{children(pickup, data.hub)}</>;
}

async function pickupAction(id: number, action: string, body: object = {}) {
  const updated = await request<Pickup>(`driver/pickups/${id}/${action}/`, { method: "POST", body });
  await refreshTasks();
  return updated;
}

function Checklist({ items, label }: { items: Array<[string, string]>; label: string }) {
  const [checked, setChecked] = useState(() => items.map(() => false));
  const done = checked.filter(Boolean).length;
  return (
    <Card label={label}>
      <div className="fm-card-head"><h2>{label}</h2><span className="fm-muted">{done} / {items.length} done</span></div>
      <ul className="fm-checks">
        {items.map(([title, note], index) => (
          <li key={title}>
            <label className={checked[index] ? "is-checked" : undefined}>
              <input type="checkbox" checked={checked[index]} onChange={() => setChecked(checked.map((entry, other) => other === index ? !entry : entry))} />
              <span><strong>{title}</strong><span className="fm-muted">{note}</span></span>
            </label>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function PickupDetail({ id }: { id: number }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  return (
    <Gate id={id}>{(pickup) => {
      const farm = pickup.farmer.farm;
      const place = farm?.village || pickup.farmer.village;
      async function arrive() {
        setBusy(true);
        setProblem("");
        try { await pickupAction(id, "arrive"); } catch (cause) { setProblem(message(cause)); } finally { setBusy(false); }
      }
      return (
        <Page title={`Farmer pickup · ${poNumber(id)}`} back={{ to: "", label: "Tasks" }}
          actions={<Chip tone={pickup.status === "arrived" ? "success" : "warning"}>{pickup.status === "arrived" ? "At farm gate" : "En route to farm gate"}</Chip>}>
          {pickup.supplier_response !== "accepted" && <Notice tone="warning" title="Waiting for the farmer">The farmer has not accepted this purchase order yet. Check with procurement before driving out.</Notice>}
          {pickup.ready_at ? <Notice tone="success">The farmer marked the harvest ready at {clock(pickup.ready_at)}.</Notice>
            : pickup.supplier_response === "accepted" && <Notice tone="info">The farmer has not marked the harvest ready yet.</Notice>}
          <Card label="Assigned farmer">
            <div className="fm-row">
              <span className="fm-kpi-icon fm-kpi-icon--brand"><Icon name="user" /></span>
              <div className="dr-grow"><p className="fm-eyebrow">Assigned farmer</p><p className="fm-strong">{pickup.farmer.name}</p>{pickup.farmer.mobile && <p className="fm-muted">+91 {pickup.farmer.mobile}</p>}</div>
              {pickup.farmer.mobile && <a className="fm-button fm-button--outline" href={`tel:+91${pickup.farmer.mobile}`}><Icon name="chat" size={18} />Call</a>}
            </div>
            <Facts rows={[["Farm", farm?.name || "Farm gate"], ["Location", place || "Ask the farmer"], ["Pickup time", pickup.pickup_at ? clock(pickup.pickup_at) : "To be confirmed"]]} />
          </Card>
          <Card label="Produce details">
            {pickup.grade && <Chip tone="brand">Grade {pickup.grade} harvest</Chip>}
            <h2>{pickup.product}</h2>
            <div className="fm-tiles">
              <div><span className="fm-kpi-label">Expected quantity</span><strong>{Number(pickup.quantity).toLocaleString("en-IN")} {pickup.unit}</strong></div>
              <div><span className="fm-kpi-label">Crates packed</span><strong>{pickup.expected_crates ?? "—"}</strong></div>
            </div>
          </Card>
          <Checklist label="Pre-pickup checklist" items={[
            [`Verify ${pickup.expected_crates ? `${pickup.expected_crates} ` : ""}crates`, "Count crates against the farmer's packing"],
            ["Check harvest freshness", "Firm produce, no heating inside crates"],
            ["Weigh the lot", "Use the van scale or the farmer's weighing slip"],
          ]} />
          <ErrorLine text={problem} />
          <div className="fm-actions fm-actions--stack">
            <a className="fm-button fm-button--outline fm-button--block" href={directions({ latitude: farm?.latitude, longitude: farm?.longitude, query: place })} target="_blank" rel="noreferrer"><Icon name="locate" size={18} />Navigate to farm</a>
            {pickup.status === "assigned"
              ? <button type="button" className="fm-button fm-button--primary fm-button--block fm-button--large" disabled={busy} onClick={() => void arrive()}><Icon name="pin" />Arrived at farm gate</button>
              : <Link className="fm-button fm-button--primary fm-button--block fm-button--large" to={`pickups/${id}/proof`}><Icon name="camera" />Record pickup proof</Link>}
            <Link className="fm-button fm-button--ghost-danger fm-button--block" to={`incident?order=${id}`}><Icon name="alert" size={18} />Report an issue</Link>
          </div>
        </Page>
      );
    }}</Gate>
  );
}

export function PickupProof({ id }: { id: number }) {
  const [values, setValues] = useState<{ crates: string; net_weight_kg: string; temperature_c: string; notes: string }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [photoError, setPhotoError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  return (
    <Gate id={id}>{(pickup) => {
      const current = values ?? {
        crates: String(pickup.crates ?? pickup.expected_crates ?? ""), net_weight_kg: pickup.net_weight_kg ?? "",
        temperature_c: pickup.temperature_c ?? "", notes: pickup.notes,
      };
      const submitted = pickup.status === "picked_up" || pickup.status === "at_hub";
      async function addPhotos(files: File[]) {
        setPhotoError("");
        for (const file of files) {
          try { await upload(`driver/pickups/${id}/photos/`, {}, { file }); } catch (cause) { setPhotoError(message(cause)); break; }
        }
        await refreshTasks();
      }
      async function submit() {
        setBusy(true);
        setProblem("");
        try {
          await pickupAction(id, "proof", {
            crates: Number(current.crates), net_weight_kg: current.net_weight_kg,
            temperature_c: current.temperature_c === "" ? null : current.temperature_c, notes: current.notes,
          });
          go(`pickups/${id}/hub`);
        } catch (cause) {
          setProblem(message(cause));
        } finally {
          setBusy(false);
        }
      }
      const set = (key: keyof typeof current) => (event: { currentTarget: { value: string } }) => {
        const next = event.currentTarget.value;
        setValues({ ...current, [key]: next });
      };
      return (
        <Page title="Pickup proof" eyebrow={poNumber(id)} back={{ to: `pickups/${id}`, label: "Pickup" }}>
          <Card tone="soft" label="Lot">
            <p className="fm-eyebrow">Lot ID</p>
            <p className="dr-lot">{pickup.lot_code ?? "Assigned when you submit"}</p>
            <Facts rows={[["Farmer & origin", `${pickup.farmer.name}${pickup.farmer.farm?.village ? ` (${pickup.farmer.farm.village})` : ""}`], ["Ordered", `${Number(pickup.quantity).toLocaleString("en-IN")} ${pickup.unit} ${pickup.product}`]]} />
          </Card>
          <fieldset className="fm-fieldset" disabled={busy || submitted}>
            <div className="fm-grid-2">
              <Field label="Actual crate count">{(props) => <input {...props} type="number" min="1" max="999" inputMode="numeric" value={current.crates} onChange={set("crates")} />}</Field>
              <Field label="Net weight (kg)" hint="After deducting crate weight.">{(props) => <input {...props} inputMode="decimal" value={current.net_weight_kg} onChange={set("net_weight_kg")} />}</Field>
            </div>
            <Field label="Produce temperature (°C)" optional>{(props) => <input {...props} inputMode="decimal" value={current.temperature_c} onChange={set("temperature_c")} />}</Field>
            <Field label="Pickup notes" optional>{(props) => <textarea {...props} rows={2} maxLength={500} placeholder="e.g. Clean ventilated crates, morning harvest" value={current.notes} onChange={set("notes")} />}</Field>
          </fieldset>
          <Card label="Photo evidence">
            <div className="fm-card-head"><h2>Photo evidence</h2><Chip>{pickup.photos.length}/4 attached</Chip></div>
            <div className="fm-photo-grid">
              {pickup.photos.map((photo, index) => <img key={photo} className="fm-thumb" src={photoUrl(photo)} alt={`Pickup photo ${index + 1}`} />)}
              {pickup.photos.length < 4 && <button type="button" className="fm-photo fm-photo--add fm-button fm-button--outline" onClick={() => picker.current?.click()}><Icon name="camera" />Add photo</button>}
            </div>
            <input ref={picker} type="file" accept="image/*" capture="environment" multiple hidden onChange={(event) => { const files = [...(event.currentTarget.files ?? [])]; event.currentTarget.value = ""; void addPhotos(files); }} />
            <ErrorLine text={photoError} />
          </Card>
          <ErrorLine text={problem} />
          {submitted
            ? <Link className="fm-button fm-button--primary fm-button--block fm-button--large" to={`pickups/${id}/hub`}>Continue to hub drop-off<Icon name="forward" /></Link>
            : <button type="button" className="fm-button fm-button--primary fm-button--block fm-button--large" disabled={busy || !(Number(current.crates) > 0) || !(Number(current.net_weight_kg) > 0)} onClick={() => void submit()}>
              <Icon name="send" />{busy ? "Submitting…" : "Submit pickup proof & depart"}</button>}
        </Page>
      );
    }}</Gate>
  );
}

export function PickupHub({ id }: { id: number }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");
  if (done) {
    return (
      <Page title="Hub drop-off confirmed" back={{ to: "", label: "Tasks" }}>
        <Notice tone="success" title={`Lot ${done} handed to the hub`}>The warehouse team weighs and checks it next. The farmer can follow it in their app.</Notice>
        <Link className="fm-button fm-button--primary" to="">Back to tasks</Link>
      </Page>
    );
  }
  return (
    <Gate id={id}>{(pickup, hub) => {
      async function confirm() {
        setBusy(true);
        setProblem("");
        try {
          await pickupAction(id, "hub-drop");
          setDone(pickup.lot_code ?? poNumber(id));
        } catch (cause) {
          setProblem(message(cause));
        } finally {
          setBusy(false);
        }
      }
      return (
        <Page title="Hub drop-off" eyebrow={hub || "Collection hub"} back={{ to: `pickups/${id}/proof`, label: "Pickup proof" }}>
          {pickup.status !== "picked_up" && <Notice tone="warning">Submit pickup proof before dropping off at the hub.</Notice>}
          <Card label="Inbound lot summary">
            <p className="fm-eyebrow">Inbound lot</p>
            <p className="dr-lot">{pickup.lot_code ?? "—"}</p>
            <div className="fm-tiles">
              <div><span className="fm-kpi-label">Produce</span><strong>{pickup.product}</strong><span className="fm-muted">{pickup.farmer.farm?.village || pickup.farmer.name}</span></div>
              <div><span className="fm-kpi-label">Load</span><strong>{pickup.crates ?? "—"} crates</strong><span className="fm-muted">{pickup.net_weight_kg ? `${Number(pickup.net_weight_kg)} kg net` : ""}</span></div>
            </div>
          </Card>
          <Checklist label="Drop-off checklist" items={[
            ["Unload crates at the receiving bay", "Keep the lot together for weighing"],
            ["Hand over crate tags", `Show lot ${pickup.lot_code ?? ""} to the receiving team`],
            ["Wait for the weigh-in to start", "The warehouse records the official receipt"],
          ]} />
          <ErrorLine text={problem} />
          <button type="button" className="fm-button fm-button--primary fm-button--block fm-button--large" disabled={busy || pickup.status !== "picked_up"} onClick={() => void confirm()}>
            <Icon name="checkCircle" />{busy ? "Confirming…" : "Confirm hub drop-off"}</button>
        </Page>
      );
    }}</Gate>
  );
}

function CodeInput({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const boxes = useRef<Array<HTMLInputElement | null>>([]);
  return (
    <div className="dr-code" role="group" aria-label="Coordinator code">
      {[0, 1, 2, 3].map((index) => (
        <input key={index} ref={(element) => { boxes.current[index] = element; }} inputMode="numeric" autoComplete="one-time-code"
          aria-label={`Digit ${index + 1}`} maxLength={4} disabled={disabled} value={value[index] ?? ""}
          onChange={(event) => {
            const digits = event.currentTarget.value.replace(/\D/g, "");
            const next = (value.slice(0, index) + digits + value.slice(index + 1)).slice(0, 4);
            onChange(next);
            boxes.current[Math.min(index + Math.max(digits.length, 1), 3)]?.focus();
          }}
          onKeyDown={(event) => { if (event.key === "Backspace" && !value[index] && index > 0) boxes.current[index - 1]?.focus(); }} />
      ))}
    </div>
  );
}

/** A finger or mouse signature, exported as a PNG for proof of delivery. */
function SignaturePad({ onChange }: { onChange: (blob: Blob | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);
  function point(event: ReactPointerEvent<HTMLCanvasElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return [(event.clientX - box.left) * (event.currentTarget.width / box.width), (event.clientY - box.top) * (event.currentTarget.height / box.height)] as const;
  }
  function finish() {
    if (!drawing.current) return;
    drawing.current = false;
    canvas.current?.toBlob((blob) => onChange(blob), "image/png");
  }
  function clear() {
    const context = canvas.current?.getContext("2d");
    context?.clearRect(0, 0, canvas.current!.width, canvas.current!.height);
    setEmpty(true);
    onChange(null);
  }
  return (
    <div className="dr-signature">
      <canvas ref={canvas} width={640} height={220} aria-label="Signature area. Ask the recipient to sign with a finger."
        onPointerDown={(event) => {
          const context = event.currentTarget.getContext("2d")!;
          event.currentTarget.setPointerCapture(event.pointerId);
          context.lineWidth = 4;
          context.lineCap = "round";
          context.strokeStyle = "#17231b";
          context.beginPath();
          context.moveTo(...point(event));
          drawing.current = true;
          setEmpty(false);
        }}
        onPointerMove={(event) => {
          if (!drawing.current) return;
          const context = event.currentTarget.getContext("2d")!;
          context.lineTo(...point(event));
          context.stroke();
        }}
        onPointerUp={finish} onPointerLeave={finish} />
      {empty && <span className="dr-signature-hint" aria-hidden="true">Sign here</span>}
      <button type="button" className="fm-button fm-button--ghost" onClick={clear}>Clear</button>
    </div>
  );
}

function ProofOfDelivery({ group }: { group: Community }) {
  const [photo, setPhoto] = useState<File>();
  const [signature, setSignature] = useState<Blob | null>(null);
  const [name, setName] = useState(group.handover?.received_by_name ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : ""), [photo]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const picker = useRef<HTMLInputElement>(null);
  const handover = group.handover!;
  if (handover.proof_at) {
    return (
      <Card label="Proof of delivery">
        <div className="fm-card-head"><h2>Proof of delivery</h2><Chip tone="success" icon="checkCircle">Submitted {clock(handover.proof_at)}</Chip></div>
        <div className="fm-photo-grid">{handover.photos.map((id) => <img key={id} className="fm-thumb" src={photoUrl(id)} alt="Delivery photo" />)}
          {handover.signature && <img className="fm-thumb dr-sign-thumb" src={photoUrl(handover.signature)} alt={`Signature of ${handover.received_by_name}`} />}</div>
        <Facts rows={[["Received by", handover.received_by_name], ["Handed over", clock(handover.confirmed_at)]]} />
      </Card>
    );
  }
  async function submit() {
    setBusy(true);
    setProblem("");
    try {
      await upload(`driver/communities/${group.apartment_id}/proof/`, { received_by_name: name }, { photo, signature: signature ?? undefined });
      await refreshTasks();
    } catch (cause) {
      setProblem(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const hasPhoto = Boolean(photo) || handover.photos.length > 0;
  const hasSignature = Boolean(signature) || handover.signature !== null;
  return (
    <Card label="Proof of delivery">
      <div className="fm-card-head"><h2>Proof of delivery</h2><span className="fm-muted">{group.bags} bags ready for sign-off</span></div>
      <div className="fm-group">
        <p className="fm-strong">Photo proof</p>
        <input ref={picker} type="file" accept="image/*" capture="environment" hidden onChange={(event) => { setPhoto(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
        <div className="fm-photo-grid">
          {preview && <img className="fm-thumb" src={preview} alt="Delivery photo to submit" />}
          {!preview && handover.photos.map((id) => <img key={id} className="fm-thumb" src={photoUrl(id)} alt="Delivery photo" />)}
          <button type="button" className="fm-photo fm-photo--add fm-button fm-button--outline" onClick={() => picker.current?.click()}><Icon name="camera" />{hasPhoto ? "Retake photo" : "Take photo"}</button>
        </div>
      </div>
      <Field label="Received by" hint="Name of the person who took the bags.">{(props) => <input {...props} maxLength={120} value={name} onChange={(event) => setName(event.currentTarget.value)} />}</Field>
      <div className="fm-group"><p className="fm-strong">Signature</p><SignaturePad onChange={setSignature} /></div>
      <ErrorLine text={problem} />
      <button type="button" className="fm-button fm-button--primary fm-button--block fm-button--large" disabled={busy || !hasPhoto || !hasSignature} onClick={() => void submit()}>
        <Icon name="checkCircle" />{busy ? "Submitting…" : "Submit proof of delivery"}</button>
    </Card>
  );
}

export function CommunityStop({ id }: { id: number }) {
  const { data, error, retry } = useTasks();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  if (!data) return error ? <ErrorLine text={error} retry={() => void retry()} /> : <Loading what="this stop" />;
  const group = data.communities.find((entry) => entry.apartment_id === id);
  if (!group) return <Page title="Stop not found" back={{ to: "", label: "Tasks" }}><Empty title="No deliveries for this apartment today." /></Page>;
  const handover = group.handover;
  async function act(path: string, body: object = {}) {
    setBusy(true);
    setProblem("");
    try {
      const updated = await request<Community>(`driver/communities/${id}/${path}/`, { method: "POST", body });
      store(tasksPath, { ...data!, communities: data!.communities.map((entry) => entry.apartment_id === id ? updated : entry) });
      setCode("");
    } catch (cause) {
      setProblem(message(cause));
      if (path === "handover") await refreshTasks();
    } finally {
      setBusy(false);
    }
  }
  const building = group.orders.filter((entry) => entry.handover !== "doorstep");
  const doorstep = group.orders.filter((entry) => entry.handover === "doorstep");
  return (
    <Page title={group.name} eyebrow="Community stop" back={{ to: "", label: "Tasks" }}
      actions={<Chip tone={handover?.confirmed_at ? "success" : handover ? "brand" : "neutral"} icon="pin">{handover?.confirmed_at ? "Handed over" : handover ? "Arrived at gate" : "On the way"}</Chip>}>
      <Card label="Stop">
        <p className="fm-muted">{[group.locality, group.city].filter(Boolean).join(", ")}</p>
        <div className="fm-tiles">
          <div><span className="fm-kpi-label"><Icon name="clock" size={14} /> Delivery slot</span><strong>{slot(group.starts_at, group.ends_at)}</strong></div>
          <div><span className="fm-kpi-label"><Icon name="crate" size={14} /> Drop-off load</span><strong>{group.bags} household bag{group.bags === 1 ? "" : "s"}</strong>
            <span className="fm-muted">{building.length} for the coordinator · {doorstep.length} doorstep</span></div>
        </div>
        {!handover && <a className="fm-button fm-button--outline" href={directions({ query: [group.name, group.locality, group.city].filter(Boolean).join(", ") })} target="_blank" rel="noreferrer"><Icon name="locate" size={18} />Navigate</a>}
      </Card>
      <ErrorLine text={problem} />
      {!handover && (
        <button type="button" className="fm-button fm-button--primary fm-button--block fm-button--large" disabled={busy} onClick={() => void act("arrive")}>
          <Icon name="pin" />Arrived at gate</button>
      )}
      {handover && !handover.confirmed_at && (
        <Card label="Handover verification">
          <div className="fm-card-head"><div><h2>Handover verification</h2><p className="fm-muted">Ask the coordinator to open Farm2Apartment → Collection handoff → Show handover code.</p></div><Icon name="shield" /></div>
          {handover.locked_until
            ? <Notice tone="danger">Too many wrong codes. Try again after {clock(handover.locked_until)}.</Notice>
            : <>
              <p className="fm-strong">Coordinator code</p>
              <CodeInput value={code} onChange={setCode} disabled={busy} />
              {!handover.code_active && <p className="fm-muted fm-small">The coordinator hasn't shown a code yet, or it expired.</p>}
              <button type="button" className="fm-button fm-button--primary fm-button--block fm-button--large" disabled={busy || code.length !== 4} onClick={() => void act("handover", { code })}>
                <Icon name="checkCircle" />{busy ? "Checking…" : "Complete coordinator handover"}</button>
            </>}
        </Card>
      )}
      {handover?.confirmed_at && (
        <>
          <Notice tone="success" title={`Handed to ${handover.received_by_name}`}>
            {data.verified_collection && building.length
              ? `${building.length} bag${building.length === 1 ? " is" : "s are"} now with the coordinator; residents collect with their codes.`
              : "Record proof of delivery below."}
          </Notice>
          <ProofOfDelivery group={group} />
        </>
      )}
      {(doorstep.length > 0 || !data.verified_collection) && group.orders.length > 0 && (
        <HandoffWorkspace heading="h2" title={data.verified_collection ? "Doorstep handoffs" : "Resident handoffs"}
          orderIds={(data.verified_collection ? doorstep : group.orders).map((entry) => entry.order_id)} onChange={() => void refreshTasks()} />
      )}
      <Link className="fm-button fm-button--ghost-danger fm-button--block" to={`incident?apartment=${id}`}><Icon name="alert" size={18} />Report issue at gate</Link>
    </Page>
  );
}

const incidentKinds: Array<[string, string, IconName]> = [
  ["gate_access", "Gate access denied", "shield"], ["traffic", "Traffic / route delay", "truck"],
  ["cold_chain", "Cold-chain temperature alert", "alert"], ["damaged", "Damaged crate", "crate"],
  ["coordinator", "Coordinator unavailable", "user"], ["vehicle", "Vehicle problem", "truck"], ["other", "Something else", "info"],
];
const delays = [15, 30, 45, 60, 120];

export function IncidentReport() {
  const params = new URLSearchParams(window.location.search);
  const apartmentId = Number(params.get("apartment")) || null;
  const orderId = Number(params.get("order")) || null;
  const { data } = useTasks();
  const [kind, setKind] = useState("");
  const [delay, setDelay] = useState<number | null>(null);
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState(false);
  const key = useRef<string>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  const stop = apartmentId ? data?.communities.find((entry) => entry.apartment_id === apartmentId)?.name
    : orderId ? `Farm pickup ${poNumber(orderId)}` : undefined;
  async function submit() {
    setBusy(true);
    setProblem("");
    key.current ??= crypto.randomUUID();
    try {
      await upload("driver/incidents/", { request_key: key.current, kind, description, delay_minutes: delay, apartment_id: apartmentId, order_id: orderId }, { photo: photos });
      await reload("driver/incidents/");
      setDone(true);
    } catch (cause) {
      setProblem(message(cause));
    } finally {
      setBusy(false);
    }
  }
  if (done) {
    return (
      <Page title="Incident reported" back={{ to: "", label: "Tasks" }}>
        <Notice tone="success" title="Hub operations has your report">They will follow up with you and the community. Carry on with your next stop if it is safe.</Notice>
        <Link className="fm-button fm-button--primary" to="">Back to tasks</Link>
      </Page>
    );
  }
  return (
    <Page title="Report delay or incident" back={{ to: "", label: "Tasks" }}>
      {stop && <Notice tone="warning" title="Active delivery exception">Stop: {stop}</Notice>}
      <fieldset className="fm-group">
        <legend>Issue type</legend>
        <div className="fm-choice-list">
          {incidentKinds.map(([value, label, icon]) => (
            <label key={value} className={"fm-choice fm-choice--small" + (kind === value ? " is-selected" : "")}>
              <input type="radio" name="kind" checked={kind === value} onChange={() => setKind(value)} />
              <span className="fm-choice-icon"><Icon name={icon} /></span><span><strong>{label}</strong></span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="fm-group">
        <legend>Estimated delay <span className="fm-optional">(optional)</span></legend>
        <div className="fm-chip-row">
          {delays.map((minutes) => (
            <button key={minutes} type="button" className="fm-pill" aria-pressed={delay === minutes} onClick={() => setDelay(delay === minutes ? null : minutes)}>
              {minutes >= 120 ? "2+ hours" : minutes === 60 ? "1 hour" : `${minutes} mins`}
            </button>
          ))}
        </div>
      </fieldset>
      <Field label="Description">{(props) => <textarea {...props} rows={3} maxLength={1000} placeholder="e.g. Main service gate closed; waiting for security clearance." value={description} onChange={(event) => setDescription(event.currentTarget.value)} />}</Field>
      <fieldset className="fm-group">
        <legend>Photo evidence <span className="fm-optional">(optional, up to 4)</span></legend>
        <input ref={picker} type="file" accept="image/*" capture="environment" multiple hidden onChange={(event) => { const files = [...(event.currentTarget.files ?? [])]; setPhotos((previous) => [...previous, ...files].slice(0, 4)); event.currentTarget.value = ""; }} />
        <div className="fm-photo-grid">
          {photos.map((file, index) => <span key={index} className="fm-file-tile"><Icon name="camera" />{file.name}</span>)}
          {photos.length < 4 && <button type="button" className="fm-photo fm-photo--add fm-button fm-button--outline" onClick={() => picker.current?.click()}><Icon name="camera" />Add photo</button>}
        </div>
      </fieldset>
      <ErrorLine text={problem} />
      <button type="button" className="fm-button fm-button--primary fm-button--block fm-button--large" disabled={busy || !kind || !description.trim()} onClick={() => void submit()}>
        <Icon name="send" />{busy ? "Sending…" : "Submit incident report"}</button>
    </Page>
  );
}
