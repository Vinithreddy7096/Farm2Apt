import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { units, type Unit } from "../api/intake";
import {
  crops as cropChoices, fieldErrors, harvestDay, message, money, parseRupees, poNumber, qty, rate, request, todayIso,
  uploadDocument, value, type Application, type Farm, type FarmerOffer, type FarmerOrder, type FarmerSettlement, type Grade,
} from "./api";
import { kgTotal } from "./Dashboard";
import { go, Link } from "./router";
import { paths, reload, useResource } from "./store";
import {
  Card, Chip, Empty, ErrorLine, Facts, Field, Icon, Loading, Notice, Page, Stepper, Tabs, Thumb, Timeline, UploadButton,
  type Tone,
} from "./ui";

const stateTone: Record<FarmerOffer["state"], Tone> = {
  submitted: "warning", reviewed: "success", declined: "danger", withdrawn: "neutral",
};
const stateLabel: Record<FarmerOffer["state"], string> = {
  submitted: "With procurement", reviewed: "Reviewed · ready for a PO", declined: "Not taken up", withdrawn: "Marked unavailable",
};

function isListed(offer: FarmerOffer) {
  return (offer.state === "submitted" || offer.state === "reviewed") && !offer.purchase_order_id;
}

function OperationsOnly() {
  return (
    <Notice tone="brand" icon="shield">
      Visible only to Farm2Apartment operations. Listing produce does not publish it to any public storefront.
    </Notice>
  );
}

export function MyProduce({ application }: { application: Application }) {
  const { data, error, retry } = useResource<FarmerOffer[]>(paths.offers);
  const listed = (data ?? []).filter(isListed);
  const next = [...listed].sort((a, b) => a.harvest_start.localeCompare(b.harvest_start))[0];
  const approved = application.status === "approved";
  return (
    <Page title="My produce" lede="Manage your upcoming harvest commitments." wide
      actions={approved && <Link className="fm-button fm-button--primary" to="produce/new"><Icon name="plus" size={18} />Add produce</Link>}>
      <OperationsOnly />
      <ErrorLine text={error} retry={() => void retry()} />
      {!data && !error && <Loading what="your produce" />}
      {data && (
        <>
          <div className="fm-kpis fm-kpis--3">
            <div className="fm-kpi"><span className="fm-kpi-label">Active listings</span><span className="fm-kpi-value">{listed.length}</span></div>
            <div className="fm-kpi"><span className="fm-kpi-label">Total committed</span><span className="fm-kpi-value">{qty(kgTotal(listed), "kg")}</span></div>
            <div className="fm-kpi"><span className="fm-kpi-label">Next harvest</span><span className="fm-kpi-value fm-kpi-value--sm">{next ? harvestDay(next.harvest_start) : "—"}</span></div>
          </div>
          {listed.length === 0 && (
            <Empty title="No produce listed" icon="sprout"
              action={approved && <Link className="fm-button fm-button--primary" to="produce/new"><Icon name="plus" size={18} />Add produce</Link>}>
              List your harvest so procurement can match it to a company purchase order.
            </Empty>
          )}
          <div className="fm-card-grid">
            {listed.map((offer) => (
              <Card key={offer.id} label={offer.product} className="fm-produce">
                <div className="fm-produce-top">
                  {offer.grade && <Chip tone="brand">Grade {offer.grade}</Chip>}
                  <Chip tone={stateTone[offer.state]}>{stateLabel[offer.state]}</Chip>
                </div>
                <div className="fm-produce-title">
                  <h2>{offer.product}</h2>
                  <span className="fm-price">{rate(offer.expected_price_paise, offer.unit)}</span>
                </div>
                <Facts rows={[
                  ["Quantity", qty(offer.quantity, offer.unit)],
                  ["Expected rate", rate(offer.expected_price_paise, offer.unit)],
                  ["Harvest", harvestDay(offer.harvest_start)],
                ]} />
                {approved && (
                  <div className="fm-actions fm-actions--split">
                    <Link className="fm-button fm-button--outline" to={`produce/${offer.id}`}><Icon name="edit" size={16} />{offer.state === "submitted" ? "Edit" : "Manage"}</Link>
                    <Link className="fm-button fm-button--ghost-danger" to={`produce/${offer.id}#unavailable`}>Mark unavailable</Link>
                  </div>
                )}
              </Card>
            ))}
          </div>
          <Link className="fm-link" to="produce/history"><Icon name="history" size={16} />Supply history</Link>
        </>
      )}
    </Page>
  );
}

interface Draft { product: string; quantity: string; unit: Unit; price: string; harvest_start: string; harvest_end: string; grade: Grade }

function initialDraft(): Draft {
  const params = new URLSearchParams(window.location.search);
  const date = params.get("date") ?? "";
  return {
    product: params.get("crop") ?? "", quantity: params.get("quantity") ?? "", unit: "kg",
    price: params.get("price") ?? "", harvest_start: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayIso(1),
    harvest_end: "", grade: "A",
  };
}

function useCropNames() {
  const farms = useResource<Farm[]>(paths.farms);
  return useMemo(() => {
    const grown = (farms.data ?? []).flatMap((farm) => farm.crops.map((entry) => entry.crop));
    return [...new Set([...grown, ...cropChoices.map((entry) => entry.name)])].slice(0, 10);
  }, [farms.data]);
}

export function AddProduce({ application }: { application: Application }) {
  const [draft, setDraft] = useState(initialDraft);
  const [photos, setPhotos] = useState<File[]>([]);
  const [step, setStep] = useState<"form" | "review" | "done">("form");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [photoProblem, setPhotoProblem] = useState("");
  const [saved, setSaved] = useState<FarmerOffer>();
  const key = useRef<string>(undefined);
  const photoInput = useRef<HTMLInputElement>(null);
  const names = useCropNames();
  const previews = useMemo(() => photos.map((file) => URL.createObjectURL(file)), [photos]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  if (application.status !== "approved") {
    return <Page title="Add produce" back={{ to: "produce", label: "My produce" }}><Notice tone="warning">Only approved partners can list produce.</Notice></Page>;
  }
  const pricePaise = parseRupees(draft.price);
  const set = <K extends keyof Draft>(field: K, entry: Draft[K]) => setDraft((previous) => ({ ...previous, [field]: entry }));

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problems: Record<string, string> = {};
    if (!draft.product.trim()) problems.product = "Choose or type a crop.";
    if (!(Number(draft.quantity) > 0)) problems.quantity = "Enter the quantity you can supply.";
    if (pricePaise === null) problems.expected_price_paise = "Enter a price in rupees, e.g. 20 or 20.50.";
    if (!draft.harvest_start) problems.harvest_start = "Choose the harvest date.";
    if (draft.harvest_end && draft.harvest_end < draft.harvest_start) problems.harvest_end = "The last harvest day must be on or after the first.";
    setErrors(problems);
    if (Object.keys(problems).length === 0) {
      setStep("review");
      window.scrollTo({ top: 0 });
    }
  }

  async function submit() {
    setBusy(true);
    setError("");
    key.current ??= crypto.randomUUID();
    try {
      const offer = await request<FarmerOffer>(paths.offers, {
        method: "POST",
        body: {
          submission_key: key.current, product: draft.product.trim(), quantity: draft.quantity, unit: draft.unit,
          expected_price_paise: pricePaise, harvest_start: draft.harvest_start,
          harvest_end: draft.harvest_end || draft.harvest_start, grade: draft.grade,
        },
      });
      let failed = 0;
      for (const file of photos) {
        try { await uploadDocument("produce_photo", file, { offer_id: offer.id }); } catch { failed += 1; }
      }
      if (failed) setPhotoProblem(`${failed} photo${failed > 1 ? "s" : ""} could not be uploaded. Add ${failed > 1 ? "them" : "it"} again from My produce.`);
      await reload(paths.offers);
      setSaved(offer);
      setStep("done");
      window.scrollTo({ top: 0 });
    } catch (cause) {
      setErrors(fieldErrors(cause));
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  if (step === "done" && saved) {
    return (
      <Page title="Supply submitted!" eyebrow="Sent to Farm2Apartment operations">
        <Card className="fm-success">
          <span className="fm-success-icon"><Icon name="checkCircle" size={40} /></span>
          <p className="fm-lede">{saved.product} ({qty(saved.quantity, saved.unit)} @ {rate(saved.expected_price_paise, saved.unit)}) for {harvestDay(saved.harvest_start)} has been sent to procurement.</p>
          <OperationsOnly />
          {photoProblem && <Notice tone="warning">{photoProblem}</Notice>}
        </Card>
        <Card label="Next steps">
          <h2>Next steps</h2>
          <Timeline label="What happens next" items={[
            { title: "Submitted", detail: "Procurement reviews your harvest availability.", state: "done" },
            { title: "Purchase order", detail: "If it matches apartment demand, you receive a company purchase order to accept.", state: "current" },
            { title: "Pickup & payment", detail: "Produce is collected, checked at the hub and settled to your bank.", state: "upcoming" },
          ]} />
        </Card>
        <div className="fm-actions fm-actions--split">
          <Link className="fm-button fm-button--outline" to="produce">Back to my produce</Link>
          <button type="button" className="fm-button fm-button--primary" onClick={() => { setDraft({ ...initialDraft(), product: "", quantity: "", price: "" }); setPhotos([]); setSaved(undefined); key.current = undefined; setStep("form"); }}>
            <Icon name="plus" size={18} />Add another crop
          </button>
        </div>
      </Page>
    );
  }

  if (step === "review") {
    return (
      <Page title="Review supply submission" eyebrow="Step 2 of 2" back={{ to: "produce", label: "My produce" }}>
        <OperationsOnly />
        <Card label="Produce lot">
          <div className="fm-produce-top">{draft.grade && <Chip tone="brand">Grade {draft.grade}</Chip>}</div>
          <h2>{draft.product}</h2>
          <Facts rows={[
            ["Available quantity", qty(draft.quantity, draft.unit)],
            ["Harvest date", draft.harvest_end && draft.harvest_end !== draft.harvest_start
              ? `${harvestDay(draft.harvest_start)} – ${harvestDay(draft.harvest_end)}` : harvestDay(draft.harvest_start)],
            ["Expected procurement price", rate(pricePaise!, draft.unit)],
          ]} />
          <div className="fm-total"><span>Estimated value</span><strong>{money(value(draft.quantity, pricePaise!))}</strong></div>
        </Card>
        {previews.length > 0 && (
          <Card label="Attached photos">
            <h2>Attached photos <Chip>{previews.length}</Chip></h2>
            <div className="fm-photo-grid">{previews.map((url, index) => <img key={url} className="fm-thumb" src={url} alt={`Lot photo ${index + 1}`} />)}</div>
          </Card>
        )}
        <ErrorLine text={error} />
        <div className="fm-actions fm-actions--stack">
          <button type="button" className="fm-button fm-button--primary fm-button--block" disabled={busy} onClick={() => void submit()}>
            <Icon name="send" size={18} />{busy ? "Submitting…" : "Submit to Farm2Apartment"}
          </button>
          <button type="button" className="fm-button fm-button--outline fm-button--block" disabled={busy} onClick={() => setStep("form")}>
            <Icon name="edit" size={18} />Edit details
          </button>
        </div>
      </Page>
    );
  }

  return (
    <Page title="Add produce" eyebrow="Step 1 of 2" lede="List your harvest for Farm2Apartment pickup." back={{ to: "produce", label: "My produce" }}>
      <form className="fm-form" onSubmit={review} noValidate>
        <fieldset className="fm-group">
          <legend><span className="fm-step-num">1</span>Select crop</legend>
          <div className="fm-chip-row">
            {names.map((name) => (
              <label key={name} className={"fm-pill" + (draft.product === name ? " is-selected" : "")}>
                <input type="radio" name="crop" checked={draft.product === name} onChange={() => set("product", name)} />{name}
              </label>
            ))}
          </div>
          <Field label="Or type a crop" error={errors.product}>{(props) => <input {...props} maxLength={120} value={draft.product} onChange={(event) => set("product", event.currentTarget.value)} />}</Field>
        </fieldset>
        <fieldset className="fm-group">
          <legend><span className="fm-step-num">2</span>Available quantity</legend>
          <div className="fm-grid-2 fm-grid-2--unit">
            <Field label="Quantity" error={errors.quantity}>{(props) => <input {...props} type="number" min="0.001" step="any" inputMode="decimal" value={draft.quantity} onChange={(event) => set("quantity", event.currentTarget.value)} />}</Field>
            <Field label="Unit">{(props) => (
              <select {...props} value={draft.unit} onChange={(event) => set("unit", event.currentTarget.value as Unit)}>
                {units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
              </select>
            )}</Field>
          </div>
        </fieldset>
        <fieldset className="fm-group">
          <legend><span className="fm-step-num">3</span>Expected procurement price</legend>
          <Field label={`Price per ${draft.unit} (₹)`} error={errors.expected_price_paise}>
            {(props) => <div className="fm-prefix"><span>₹</span><input {...props} inputMode="decimal" maxLength={12} value={draft.price} onChange={(event) => set("price", event.currentTarget.value)} /></div>}
          </Field>
          {pricePaise !== null && Number(draft.quantity) > 0 && <p className="fm-muted">Estimated value {money(value(draft.quantity, pricePaise))}</p>}
        </fieldset>
        <fieldset className="fm-group">
          <legend><span className="fm-step-num">4</span>Harvest date</legend>
          <div className="fm-grid-2">
            <Field label="Harvest date" error={errors.harvest_start}>{(props) => <input {...props} type="date" min={todayIso()} value={draft.harvest_start} onChange={(event) => set("harvest_start", event.currentTarget.value)} />}</Field>
            <Field label="Last harvest day" optional error={errors.harvest_end} hint="If you harvest over several days.">{(props) => <input {...props} type="date" min={draft.harvest_start} value={draft.harvest_end} onChange={(event) => set("harvest_end", event.currentTarget.value)} />}</Field>
          </div>
        </fieldset>
        <fieldset className="fm-group">
          <legend><span className="fm-step-num">5</span>Produce grade</legend>
          <div className="fm-choice-row">
            {([["A", "Grade A", "Uniform, fresh, no blemishes"], ["B", "Grade B", "Mixed size, minor marks"]] as const).map(([grade, label, note]) => (
              <label key={grade} className={"fm-choice fm-choice--small" + (draft.grade === grade ? " is-selected" : "")}>
                <input type="radio" name="grade" checked={draft.grade === grade} onChange={() => set("grade", grade)} />
                <span><strong>{label}</strong><span className="fm-muted">{note}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="fm-group">
          <legend><span className="fm-step-num">6</span>Photos <span className="fm-optional">(optional, up to 4)</span></legend>
          <input ref={photoInput} type="file" accept="image/*" multiple hidden onChange={(event) => {
            const chosen = [...(event.currentTarget.files ?? [])];
            setPhotos((previous) => [...previous, ...chosen].slice(0, 4));
            event.currentTarget.value = "";
          }} />
          <div className="fm-photo-grid">
            {previews.map((url, index) => (
              <figure key={url} className="fm-photo">
                <img className="fm-thumb" src={url} alt={`Lot photo ${index + 1}`} />
                <figcaption><button type="button" className="fm-icon-button" aria-label={`Remove photo ${index + 1}`} onClick={() => setPhotos(photos.filter((_, other) => other !== index))}><Icon name="trash" size={16} /></button></figcaption>
              </figure>
            ))}
            {photos.length < 4 && <button type="button" className="fm-photo fm-photo--add fm-button fm-button--outline" onClick={() => photoInput.current?.click()}><Icon name="camera" />Add photo</button>}
          </div>
          <p className="fm-muted fm-small">Visible only to Farm2Apartment operations.</p>
        </fieldset>
        <button type="submit" className="fm-button fm-button--primary fm-button--block">Review submission<Icon name="forward" size={18} /></button>
      </form>
    </Page>
  );
}

export function EditProduce({ id }: { id: number }) {
  const { data, error: loadError, retry } = useResource<FarmerOffer[]>(paths.offers);
  const offer = data?.find((entry) => entry.id === id);
  const [quantity, setQuantity] = useState<number>();
  const [price, setPrice] = useState<string>();
  const [harvest, setHarvest] = useState<string>();
  const [confirming, setConfirming] = useState(window.location.hash === "#unavailable");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  if (!data) return loadError ? <ErrorLine text={loadError} retry={() => void retry()} /> : <Loading what="this lot" />;
  if (!offer) return <Page title="Produce not found" back={{ to: "produce", label: "My produce" }}><Empty title="This lot is not in your list." /></Page>;

  const current = quantity ?? Number(offer.quantity);
  const pricePaise = parseRupees(price ?? (offer.expected_price_paise / 100).toFixed(2));
  const editable = offer.state === "submitted";
  const withdrawable = isListed(offer);

  async function save() {
    if (pricePaise === null || !(current > 0)) {
      setError("Enter a positive quantity and a price in rupees.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await request(`${paths.offers}${id}/`, { method: "PATCH", body: {
        quantity: String(current), expected_price_paise: pricePaise,
        harvest_start: harvest ?? offer!.harvest_start,
        // Moving the first harvest day past the last one moves the last day with it.
        harvest_end: harvest && harvest > offer!.harvest_end ? harvest : offer!.harvest_end,
      } });
      await reload(paths.offers);
      setNotice(`Supply updated for ${offer!.product} (${harvestDay(harvest ?? offer!.harvest_start)}).`);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  async function withdraw() {
    setBusy(true);
    setError("");
    try {
      await request(`${paths.offers}${id}/withdraw/`, { method: "POST", body: {} });
      await reload(paths.offers);
      go("produce");
    } catch (cause) {
      setError(message(cause));
      setBusy(false);
    }
  }
  const delta = current - Number(offer.quantity);
  return (
    <Page title="Edit available supply" back={{ to: "produce", label: "My produce" }}>
      <Card label="Batch">
        <p className="fm-eyebrow">{stateLabel[offer.state]}</p>
        <h2>{offer.product} ({harvestDay(offer.harvest_start)})</h2>
        <p className="fm-muted">{offer.grade ? `Grade ${offer.grade} · ` : ""}{offer.purchase_order_id ? poNumber(offer.purchase_order_id) : "Not yet on a purchase order"}</p>
      </Card>
      {!editable && withdrawable && (
        <Notice tone="info">Procurement has reviewed this lot, so its terms are fixed. You can still mark it unavailable.</Notice>
      )}
      {editable && (
        <Card label="Available supply quantity">
          <h2>Available supply quantity</h2>
          <p className="fm-muted">Previously listed: {qty(offer.quantity, offer.unit)}{delta !== 0 && <> · <strong className={delta < 0 ? "fm-down" : "fm-up"}>{delta > 0 ? "+" : ""}{qty(delta, offer.unit)}</strong></>}</p>
          <Field label={`Quantity (${offer.unit})`}>{(props) => <input {...props} className="fm-big-input" type="number" min="0.001" step="any" inputMode="decimal" value={current} onChange={(event) => setQuantity(Number(event.currentTarget.value))} />}</Field>
          <Stepper label="Adjust quantity" value={current} onChange={setQuantity} steps={[-50, -10, 10, 50]} unit={offer.unit} min={0} />
          <Field label={`Expected procurement price per ${offer.unit} (₹)`}>{(props) => <div className="fm-prefix"><span>₹</span><input {...props} inputMode="decimal" value={price ?? (offer.expected_price_paise / 100).toFixed(2)} onChange={(event) => setPrice(event.currentTarget.value)} /></div>}</Field>
          {pricePaise !== null && <p className="fm-muted">Estimated payout {money(value(current, pricePaise))}</p>}
          <Field label="Harvest date">{(props) => <input {...props} type="date" value={harvest ?? offer.harvest_start} onChange={(event) => setHarvest(event.currentTarget.value)} />}</Field>
          <button type="button" className="fm-button fm-button--primary fm-button--block" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save changes"}</button>
        </Card>
      )}
      {withdrawable && (offer.photos.length > 0 || editable) && (
        <Card label="Lot photos">
          <h2>Lot photos</h2>
          <div className="fm-photo-grid">{offer.photos.map((photo, index) => <Thumb key={photo} id={photo} alt={`${offer.product} lot photo ${index + 1}`} />)}</div>
          {offer.photos.length < 4 && <UploadButton kind="produce_photo" label="Add photo" capture accept="image/*" links={{ offer_id: offer.id }} onUploaded={() => void reload(paths.offers)} />}
        </Card>
      )}
      {withdrawable && (
        <Card tone="danger" label="Mark produce unavailable">
          <h2 id="unavailable">Mark produce unavailable</h2>
          <p className="fm-muted">Stop procurement from ordering this batch. This cannot be undone; list it again if it becomes available.</p>
          {confirming ? (
            <div className="fm-actions fm-actions--split">
              <button type="button" className="fm-button fm-button--danger" disabled={busy} onClick={() => void withdraw()}>Yes, mark unavailable</button>
              <button type="button" className="fm-button fm-button--outline" disabled={busy} onClick={() => setConfirming(false)}>Keep listed</button>
            </div>
          ) : <button type="button" className="fm-button fm-button--ghost-danger" onClick={() => setConfirming(true)}>Mark unavailable</button>}
        </Card>
      )}
      {!withdrawable && offer.purchase_order_id && <Link className="fm-link" to={`orders/${offer.purchase_order_id}`}>Open {poNumber(offer.purchase_order_id)} <Icon name="forward" size={16} /></Link>}
      <ErrorLine text={error} />
      {notice && <p className="fm-success-line" role="status"><Icon name="checkCircle" size={18} />{notice}</p>}
    </Page>
  );
}

type HistoryFilter = "all" | "matched" | "completed" | "expired" | "closed";

export function SupplyHistory() {
  const offers = useResource<FarmerOffer[]>(paths.offers);
  const orders = useResource<FarmerOrder[]>(paths.orders);
  const settlements = useResource<FarmerSettlement[]>(paths.settlements);
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const today = todayIso();
  const stageOf = (offer: FarmerOffer) => orders.data?.find((order) => order.id === offer.purchase_order_id)?.stage;
  const classify = (offer: FarmerOffer): Exclude<HistoryFilter, "all"> | "listed" => {
    if (offer.purchase_order_id) return stageOf(offer) === "settled" ? "completed" : "matched";
    if (offer.state === "declined" || offer.state === "withdrawn") return "closed";
    return offer.harvest_end < today ? "expired" : "listed";
  };
  const rows = offers.data ?? [];
  const shown = rows.filter((offer) => filter === "all" || classify(offer) === filter);
  const matched = rows.filter((offer) => offer.purchase_order_id).length;
  const settled = (settlements.data ?? []).filter((row) => row.status === "paid").reduce((sum, row) => sum + row.total_paise, 0);
  const labels: Record<ReturnType<typeof classify>, [string, Tone]> = {
    matched: ["Matched to PO", "success"], completed: ["Completed · paid", "brand"], expired: ["Expired · unmatched", "neutral"],
    closed: ["Not taken up", "danger"], listed: ["Listed", "warning"],
  };
  const count = (key: HistoryFilter) => rows.filter((offer) => classify(offer) === key).length;
  return (
    <Page title="Supply history" lede="Track your past harvest submissions, purchase order matches and payouts." back={{ to: "produce", label: "My produce" }} wide>
      <ErrorLine text={offers.error} retry={() => void offers.retry()} />
      {!offers.data && !offers.error && <Loading what="your supply history" />}
      <div className="fm-kpis fm-kpis--3">
        <div className="fm-kpi"><span className="fm-kpi-label">Total submitted</span><span className="fm-kpi-value">{qty(kgTotal(rows), "kg")}</span></div>
        <div className="fm-kpi"><span className="fm-kpi-label">Settled value</span><span className="fm-kpi-value">{money(settled)}</span></div>
        <div className="fm-kpi"><span className="fm-kpi-label">Match rate</span><span className="fm-kpi-value">{rows.length ? Math.round(matched / rows.length * 100) : 0}%</span></div>
      </div>
      <Tabs label="Filter supply history" value={filter} onChange={setFilter} options={[
        { value: "all", label: "All", count: rows.length }, { value: "matched", label: "Matched to PO", count: count("matched") },
        { value: "completed", label: "Completed", count: count("completed") }, { value: "expired", label: "Expired", count: count("expired") },
        { value: "closed", label: "Not taken up", count: count("closed") },
      ]} />
      {offers.data && shown.length === 0 && <Empty title="No submissions found" icon="history">Try a different filter.</Empty>}
      <ul className="fm-rows">
        {shown.map((offer) => {
          const [label, tone] = labels[classify(offer)];
          return (
            <li key={offer.id} className="fm-row-card">
              <div>
                <p className="fm-strong">{offer.product}{offer.grade && <span className="fm-muted"> · Grade {offer.grade}</span>}</p>
                <p className="fm-muted">{qty(offer.quantity, offer.unit)} @ {rate(offer.expected_price_paise, offer.unit)} · Submitted {new Date(offer.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</p>
                <p><Chip tone={tone}>{label}</Chip>{offer.purchase_order_id && <> <Link to={`orders/${offer.purchase_order_id}`}>{poNumber(offer.purchase_order_id)}</Link></>}</p>
                {offer.review_reason && offer.state === "declined" && <p className="fm-muted fm-small">Procurement: {offer.review_reason}</p>}
              </div>
              <span className="fm-price">{money(value(offer.quantity, offer.expected_price_paise))}</span>
            </li>
          );
        })}
      </ul>
    </Page>
  );
}

// Voice entry: the browser's speech recognition turns speech into text, which we parse into the Add produce form.
interface Recognition extends EventTarget {
  lang: string; interimResults: boolean; continuous: boolean;
  start(): void; stop(): void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type RecognitionClass = new () => Recognition;

const cropWords: Array<[string, RegExp]> = [
  ["Tomatoes", /tomato|tamatar|టమాట|टमाटर/i], ["Okra", /okra|bhindi|lady.?finger|bendakaya|బెండ|भिंडी/i],
  ["Spinach", /spinach|palak|palakura|పాలకూర|पालक/i], ["Coriander", /coriander|dhania|kothimeera|కొత్తిమీర|धनिया/i],
  ["Green chillies", /chill?i|mirchi|mirapakaya|మిర్చి|మిరప|मिर्च/i], ["Bottle gourd", /bottle gourd|lauki|sorakaya|సొరకాయ|लौकी/i],
  ["Onions", /onion|pyaz|ullipaya|ఉల్లి|प्याज/i], ["Brinjal", /brinjal|eggplant|baingan|vankaya|వంకాయ|बैंगन/i],
];
const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export function parseSpeech(text: string) {
  const lower = text.toLowerCase();
  const product = cropWords.find(([, pattern]) => pattern.test(text))?.[0] ?? "";
  const quantity = /(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilo|kilos|kilogram|కిలో|किलो)/i.exec(text)?.[1] ?? "";
  const price = /(?:₹|rs\.?|rupees?)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:₹|rs\.?|rupees?|రూపాయ|रुपये|रुपए)/i.exec(text);
  let date = "";
  if (/tomorrow|రేపు|कल/.test(lower)) date = todayIso(1);
  else if (/today|ఈరోజు|आज/.test(lower)) date = todayIso();
  else {
    const named = weekdays.findIndex((name) => lower.includes(name));
    if (named >= 0) {
      const now = new Date(todayIso() + "T00:00:00Z").getUTCDay();
      date = todayIso(((named - now + 7) % 7) || 7);
    }
  }
  return { product, quantity, price: price ? price[1] ?? price[2] : "", date };
}

export function VoiceSupply({ application }: { application: Application }) {
  const Speech = (window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass }).SpeechRecognition
    ?? (window as unknown as { webkitSpeechRecognition?: RecognitionClass }).webkitSpeechRecognition;
  const languages = { en: "en-IN", hi: "hi-IN", te: "te-IN" } as const;
  const [lang, setLang] = useState<keyof typeof languages>(application.language);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const recognition = useRef<Recognition>(null);
  useEffect(() => () => recognition.current?.stop(), []);
  const source = transcript || typed;
  const parsed = parseSpeech(source);

  function start() {
    if (!Speech) return;
    setError("");
    setTranscript("");
    const engine = new Speech();
    engine.lang = languages[lang];
    engine.interimResults = true;
    engine.continuous = false;
    engine.onresult = (event) => {
      setTranscript(Array.from(event.results).map((result) => result[0].transcript).join(" "));
    };
    engine.onerror = (event) => {
      setError(event.error === "not-allowed" ? "Allow microphone access to speak your supply." : "We could not hear that. Try again or type instead.");
    };
    engine.onend = () => setListening(false);
    recognition.current = engine;
    engine.start();
    setListening(true);
  }

  function confirm() {
    const params = new URLSearchParams();
    if (parsed.product) params.set("crop", parsed.product);
    if (parsed.quantity) params.set("quantity", parsed.quantity);
    if (parsed.price) params.set("price", parsed.price);
    if (parsed.date) params.set("date", parsed.date);
    window.history.pushState(null, "", `/workspaces/farmer/produce/new?${params}`);
    go("produce/new", { replace: true });
  }

  return (
    <Page title="Tap & speak your harvest" lede="Say what crop is ready, how much, when, and your price. We fill the form for you to check." back={{ to: "produce", label: "My produce" }}>
      <div className="fm-chip-row" role="group" aria-label="Speaking language">
        {(Object.keys(languages) as Array<keyof typeof languages>).map((code) => (
          <button key={code} type="button" className="fm-pill" aria-pressed={lang === code} onClick={() => setLang(code)}>
            {{ en: "English", hi: "हिन्दी", te: "తెలుగు" }[code]}
          </button>
        ))}
      </div>
      <Card className="fm-voice">
        {Speech ? (
          <>
            <button type="button" className={"fm-mic" + (listening ? " is-listening" : "")} aria-pressed={listening}
              onClick={() => (listening ? recognition.current?.stop() : start())}>
              <Icon name={listening ? "stop" : "mic"} size={40} />
              <span className="sr-only">{listening ? "Stop listening" : "Start speaking"}</span>
            </button>
            <p className="fm-strong" role="status">{listening ? "Listening… speak clearly" : transcript ? "Got it. Check the details below." : "Tap the microphone and speak"}</p>
            <p className="fm-muted fm-small">For example: “500 kg tomatoes ready Friday at 20 rupees per kg”. Your browser's speech service converts what you say to text.</p>
          </>
        ) : (
          <Notice tone="info">Speech input is not available in this browser. Type your supply below instead.</Notice>
        )}
        <Field label="Or type it" optional>{(props) => <input {...props} placeholder="500 kg tomatoes Friday 20 rupees" value={typed} onChange={(event) => { setTyped(event.currentTarget.value); setTranscript(""); }} />}</Field>
        {transcript && <blockquote className="fm-quote">“{transcript}”</blockquote>}
      </Card>
      <ErrorLine text={error} />
      {source && (
        <Card label="Detected supply details">
          <h2>Detected supply details</h2>
          <Facts rows={[
            ["Crop", parsed.product || "Not heard — choose on the next screen"],
            ["Quantity", parsed.quantity ? `${parsed.quantity} kg` : "Not heard"],
            ["Price", parsed.price ? `₹${parsed.price}/kg` : "Not heard"],
            ["Harvest", parsed.date ? harvestDay(parsed.date) : "Not heard"],
          ]} />
          <button type="button" className="fm-button fm-button--primary fm-button--block" onClick={confirm}>Confirm & review supply<Icon name="forward" size={18} /></button>
        </Card>
      )}
    </Page>
  );
}
