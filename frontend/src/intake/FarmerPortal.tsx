import { useEffect, useRef, useState, type FormEvent } from "react";
import { IntakeError, intakeMessage, intakeRequest, units, type Offer, type OfferFields, type SupplierProfile } from "../api/intake";
import { EmptyState, Metric, OfferSummary, PageHead, Status } from "./presentation";

type Draft = Omit<OfferFields, "expected_price_paise"> & { price: string };
const emptyDraft: Draft = { product: "", quantity: "", unit: "kg", price: "", harvest_start: "", harvest_end: "" };
const profileMessage = {
  pending: "Your profile is under review. You can submit offers once it is approved.",
  approved: "You can submit produce availability privately to procurement.",
  suspended: "Offer submissions are paused. Contact operations for review.",
};

export default function FarmerPortal({ heading }: { heading: "h1" | "h2" }) {
  const [profile, setProfile] = useState<SupplierProfile>();
  const [offers, setOffers] = useState<Offer[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editing, setEditing] = useState<number>();
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const submissionKey = useRef<string>(undefined);
  const formHeading = useRef<HTMLHeadingElement>(null);

  async function refresh() {
    setLoadError("");
    try {
      const [current, history] = await Promise.all([
        intakeRequest<SupplierProfile>("supplier/profile/"),
        intakeRequest<Offer[]>("supplier/offers/"),
      ]);
      setProfile(current);
      setOffers(history);
    } catch (error) {
      setLoadError(intakeMessage(error));
    }
  }

  useEffect(() => { void refresh(); }, []);

  function clearDraft() {
    setFields({});
    setSaveError("");
    setDraft(emptyDraft);
    setEditing(undefined);
    submissionKey.current = undefined;
  }

  function edit(offer: Offer) {
    setSaveError("");
    setFields({});
    setStatus("");
    setDraft({
      product: offer.product, quantity: offer.quantity, unit: offer.unit,
      price: (offer.expected_price_paise / 100).toFixed(2),
      harvest_start: offer.harvest_start, harvest_end: offer.harvest_end,
    });
    setEditing(offer.id);
    submissionKey.current = undefined;
    formHeading.current?.focus();
  }

  function setField<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((previous) => ({ ...previous, [key]: value }));
  }

  function errorProps(field: string) {
    return fields[field] ? { "aria-invalid": true, "aria-describedby": `offer-error-${field}` } : {};
  }

  function fieldError(field: string) {
    return fields[field] && <span className="intake-field-error" id={`offer-error-${field}`}>{fields[field]}</span>;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFields({});
    setSaveError("");
    setStatus("");
    const { price, ...availability } = draft;
    if (!/^\d+(?:\.\d{1,2})?$/.test(price)) {
      setFields({ expected_price_paise: "Enter a price in INR with up to two decimal places." });
      setSaveError("Check the highlighted fields.");
      return;
    }
    const [whole, fraction = ""] = price.split(".");
    const expected_price_paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    const payload = { ...availability, expected_price_paise };
    if (editing === undefined) submissionKey.current ??= crypto.randomUUID();

    setBusy(true);
    try {
      const saved = editing === undefined
        ? await intakeRequest<Offer>("supplier/offers/", {
          method: "POST", body: { ...payload, submission_key: submissionKey.current },
        })
        : await intakeRequest<Offer>(`supplier/offers/${editing}/`, { method: "PATCH", body: payload });
      setOffers((previous) => previous.some((offer) => offer.id === saved.id)
        ? previous.map((offer) => offer.id === saved.id ? saved : offer)
        : [saved, ...previous]);
      setStatus(editing === undefined ? "Offer submitted." : "Offer updated.");
      clearDraft();
    } catch (error) {
      if (error instanceof IntakeError) {
        setFields(error.fields);
        if (error.status === 403 || error.status === 409) void refresh();
      }
      setSaveError(intakeMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const approved = profile?.status === "approved";
  const count = (state: Offer["state"]) => offers.filter((offer) => offer.state === state).length;
  return (
    <section className="intake intake-farmer">
      <PageHead heading={heading} title="Supplier workspace" eyebrow="Supplier">
        Share produce availability privately with procurement and follow each review.
      </PageHead>
      {loadError && <div className="intake-error"><p role="alert">{loadError}</p><button type="button" onClick={refresh}>Retry</button></div>}
      {!profile && !loadError && <p role="status">Loading supplier workspace…</p>}
      {profile && (
        <>
          <div className={`intake-card intake-profile intake-profile--${profile.status}`}>
            <div className="intake-heading"><h2 className="intake-profile-title">Supplier profile</h2><Status status={profile.status} /></div>
            <p>{profileMessage[profile.status]}</p>
          </div>
          <div className="metrics" aria-label="Offer summary" role="group">
            <Metric label="Total offers" value={offers.length} note="Season to date" />
            <Metric label="Awaiting review" value={count("submitted")} note="With procurement" tone="warn" />
            <Metric label="Accepted for ordering" value={count("reviewed")} note="Reviewed by procurement" tone="accent" />
            <Metric label="Not taken up" value={count("declined")} note="Declined offers" />
          </div>
          <p role="status" className={status ? "intake-success" : undefined}>{status}</p>
          {saveError && <p role="alert" className="intake-error">{saveError}</p>}
          <div className={approved ? "intake-columns" : "intake-group"}>
          {approved && (
            <div className="intake-card intake-form-card">
              <h2 tabIndex={-1} ref={formHeading}>{editing === undefined ? "Submit an offer" : "Edit offer"}</h2>
              <form onSubmit={submit}>
                <fieldset disabled={busy} className="intake-fields">
                  <label>Product
                    <input required maxLength={120} value={draft.product} onChange={(event) => setField("product", event.target.value)} {...errorProps("product")} />
                    {fieldError("product")}
                  </label>
                  <div className="intake-field-pair">
                    <label>Quantity
                      <input required type="number" min="0.001" step="0.001" inputMode="decimal" value={draft.quantity} onChange={(event) => setField("quantity", event.target.value)} {...errorProps("quantity")} />
                      {fieldError("quantity")}
                    </label>
                    <div className="intake-field">
                      <label htmlFor="offer-unit">Unit</label>
                      <select id="offer-unit" value={draft.unit} onChange={(event) => setField("unit", event.target.value as Draft["unit"])} {...errorProps("unit")}>
                        {units.map((unit) => <option key={unit}>{unit}</option>)}
                      </select>
                      {fieldError("unit")}
                    </div>
                  </div>
                  <label>Expected price per unit (INR)
                    <input required inputMode="decimal" maxLength={12} value={draft.price} onChange={(event) => setField("price", event.target.value)} {...errorProps("expected_price_paise")} />
                    {fieldError("expected_price_paise")}
                  </label>
                  <div className="intake-field-pair">
                    <label>Harvest start
                      <input required type="date" value={draft.harvest_start} onChange={(event) => setField("harvest_start", event.target.value)} {...errorProps("harvest_start")} />
                      {fieldError("harvest_start")}
                    </label>
                    <label>Harvest end
                      <input required type="date" min={draft.harvest_start || undefined} value={draft.harvest_end} onChange={(event) => setField("harvest_end", event.target.value)} {...errorProps("harvest_end")} />
                      {fieldError("harvest_end")}
                    </label>
                  </div>
                  <button type="submit">{editing === undefined ? "Submit offer" : "Save changes"}</button>
                  {editing !== undefined && <button type="button" className="intake-outline" onClick={clearDraft}>Cancel edit</button>}
                  {editing === undefined && saveError && submissionKey.current && (
                    <button type="button" className="intake-outline" onClick={clearDraft}>Clear draft</button>
                  )}
                </fieldset>
              </form>
            </div>
          )}
          <section className="intake-group" aria-label="Offer history">
            <div className="intake-heading">
              <h2>My offers</h2>
              <span className="intake-muted">Private to procurement</span>
            </div>
            {offers.length === 0 && <EmptyState title="You have no offers yet.">{approved ? "Submitted offers appear here with their review status." : undefined}</EmptyState>}
            {offers.map((offer) => (
              <article key={offer.id} aria-label={offer.product} className="intake-card intake-row">
                <div className="intake-heading"><h3>{offer.product}</h3><Status status={offer.state} /></div>
                <OfferSummary offer={offer} />
                {offer.review_reason && <p className="intake-review"><strong>Review reason</strong> {offer.review_reason}</p>}
                {approved && offer.state === "submitted" && <button type="button" className="intake-outline" disabled={busy} onClick={() => edit(offer)}>Edit offer</button>}
              </article>
            ))}
          </section>
          </div>
        </>
      )}
    </section>
  );
}
