import { useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import {
  crops as cropChoices, documentUrl, fieldErrors, message, missingLabels, request,
  type Application, type Doc, type DocumentKind, type Farm, type PayoutAccount,
} from "./api";
import { farmerName } from "./FarmerApp";
import { go, Link } from "./router";
import { paths, reload, store, useResource } from "./store";
import {
  Card, Chip, ErrorLine, Field, Icon, Loading, Notice, Page, Steps, Thumb, Timeline, UploadButton, type FieldProps, type IconName,
} from "./ui";

const steps: Array<{ key: string; title: string; icon: IconName }> = [
  { key: "type", title: "How you supply", icon: "users" },
  { key: "details", title: "Personal & business details", icon: "user" },
  { key: "identity", title: "Identity verification", icon: "shield" },
  { key: "farm", title: "Register your farm", icon: "sprout" },
  { key: "location", title: "Farm location", icon: "pin" },
  { key: "crops", title: "Crops & season", icon: "leaf" },
  { key: "photos", title: "Farm photographs", icon: "camera" },
  { key: "bank", title: "Bank account for payouts", icon: "bank" },
  { key: "documents", title: "Supporting documents", icon: "file" },
];

interface Data { application: Application; farms: Farm[]; documents: Doc[]; accounts: PayoutAccount[] }

function complete(key: string, { application, farms, documents, accounts }: Data) {
  const missing = new Set(application.missing);
  const has = (kind: DocumentKind) => documents.some((document) => document.kind === kind);
  switch (key) {
    case "type": return true;
    case "details": return !["full_name", "mobile", "village", "district", "pin_code", "fpo_name"].some((field) => missing.has(field));
    case "identity": return has("identity_front") && has("identity_back");
    case "farm": return farms.length > 0;
    case "location": return farms.some((farm) => farm.latitude !== null);
    case "crops": return farms.some((farm) => farm.crops.length > 0);
    case "photos": return documents.filter((document) => document.kind === "farm_photo").length >= 2;
    case "bank": return accounts.length > 0;
    case "documents": return has("land_record") && has("bank_proof");
    default: return false;
  }
}

function useOnboardingData(application: Application): Data | { error: string; retry: () => void } | null {
  const farms = useResource<Farm[]>(paths.farms);
  const documents = useResource<Doc[]>(paths.documents);
  const accounts = useResource<PayoutAccount[]>(paths.accounts);
  const error = farms.error || documents.error || accounts.error;
  if (error) return { error, retry: () => void reload(paths.farms, paths.documents, paths.accounts) };
  if (!farms.data || !documents.data || !accounts.data) return null;
  return { application, farms: farms.data, documents: documents.data, accounts: accounts.data };
}

async function refreshApplication() {
  await reload(paths.application);
}

function StepFrame({ index, children, onSubmit, busy, error, next = "Save & continue", canContinue = true }: {
  index: number; children: ReactNode; onSubmit?: (event: FormEvent<HTMLFormElement>) => void; busy?: boolean;
  error?: string; next?: string; canContinue?: boolean;
}) {
  const step = steps[index];
  const forward = steps[index + 1]?.key ?? "";
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (onSubmit) onSubmit(event);
    else go("onboarding/" + forward);
  }
  return (
    <Page title={step.title} back={{ to: index ? "onboarding/" + steps[index - 1].key : "onboarding", label: "Back" }}>
      <Steps step={index + 1} total={steps.length} />
      <form className="fm-form" onSubmit={submit} noValidate>
        <fieldset disabled={busy} className="fm-fieldset">{children}</fieldset>
        <ErrorLine text={error ?? ""} />
        <div className="fm-actions">
          <button type="submit" className="fm-button fm-button--primary fm-button--block" disabled={busy || !canContinue}>
            {busy ? "Saving…" : next}{!busy && <Icon name="forward" size={18} />}
          </button>
        </div>
      </form>
    </Page>
  );
}

function TypeStep({ data }: { data: Data }) {
  const [choice, setChoice] = useState(data.application.supplier_type);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    try {
      store(paths.application, await request<Application>(paths.application, { method: "PATCH", body: { supplier_type: choice } }));
      go("onboarding/details");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const options = [
    { value: "individual" as const, title: "Individual farmer", text: "I grow and supply produce from my own or leased farm.", icon: "user" as const },
    { value: "fpo" as const, title: "FPO / farmer collective", text: "I represent a Farmer Producer Organization managing several growers.", icon: "users" as const },
  ];
  return (
    <StepFrame index={0} onSubmit={() => void save()} busy={busy} error={error} next="Continue">
      <p className="fm-lede">Choose the option that best describes how you farm so we can tailor your onboarding.</p>
      <div className="fm-choice-list" role="radiogroup" aria-label="How do you supply produce?">
        {options.map((option) => (
          <label key={option.value} className={"fm-choice" + (choice === option.value ? " is-selected" : "")}>
            <input type="radio" name="supplier_type" value={option.value} checked={choice === option.value} onChange={() => setChoice(option.value)} />
            <span className="fm-choice-icon"><Icon name={option.icon} /></span>
            <span><strong>{option.title}</strong><span className="fm-muted">{option.text}</span></span>
          </label>
        ))}
      </div>
    </StepFrame>
  );
}

function DetailsStep({ data }: { data: Data }) {
  const { application } = data;
  const [values, setValues] = useState({
    full_name: application.full_name, mobile: application.mobile, village: application.village,
    district: application.district, pin_code: application.pin_code, fpo_name: application.fpo_name,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key: keyof typeof values) => (event: { currentTarget: { value: string } }) => {
    const value = event.currentTarget.value;
    setValues((previous) => ({ ...previous, [key]: value }));
  };
  async function save() {
    setBusy(true);
    setError("");
    setErrors({});
    try {
      store(paths.application, await request<Application>(paths.application, { method: "PATCH", body: values }));
      go("onboarding/identity");
    } catch (cause) {
      setErrors(fieldErrors(cause));
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const fpo = application.supplier_type === "fpo";
  return (
    <StepFrame index={1} onSubmit={() => void save()} busy={busy} error={error}>
      <p className="fm-lede">We use these details on purchase orders and payment receipts.</p>
      <Field label="Full name" error={errors.full_name}>{(props) => <input {...props} autoComplete="name" maxLength={120} required value={values.full_name} onChange={set("full_name")} />}</Field>
      <Field label="Mobile number" hint="10 digits. Used for order and payment updates only." error={errors.mobile}>
        {(props) => (
          <div className="fm-prefix"><span>+91</span>
            <input {...props} inputMode="numeric" autoComplete="tel-national" maxLength={16} pattern="[6-9][0-9]{9}" required
              value={values.mobile} onChange={(event) => { const mobile = event.currentTarget.value.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "").slice(0, 10); setValues((previous) => ({ ...previous, mobile })); }} />
          </div>
        )}
      </Field>
      <div className="fm-grid-2">
        <Field label="Village / mandal" error={errors.village}>{(props) => <input {...props} maxLength={120} required value={values.village} onChange={set("village")} />}</Field>
        <Field label="District" error={errors.district}>{(props) => <input {...props} maxLength={80} required value={values.district} onChange={set("district")} />}</Field>
      </div>
      <Field label="PIN code" error={errors.pin_code}>
        {(props) => <input {...props} inputMode="numeric" autoComplete="postal-code" maxLength={9} required value={values.pin_code}
          onChange={(event) => { const pin_code = event.currentTarget.value.replace(/\D/g, "").slice(0, 6); setValues((previous) => ({ ...previous, pin_code })); }} />}
      </Field>
      <Field label="FPO name / registration number" optional={!fpo} error={errors.fpo_name}
        hint={fpo ? "As registered with the cooperative or company registrar." : "Leave blank if you are registering as an individual farmer."}>
        {(props) => <input {...props} maxLength={160} required={fpo} value={values.fpo_name} onChange={set("fpo_name")} />}
      </Field>
    </StepFrame>
  );
}

function DocumentSlot({ kind, title, hint, documents, optional, editable = true, accept, onChange }: {
  kind: DocumentKind; title: string; hint: string; documents: Doc[]; optional?: boolean; editable?: boolean;
  accept?: string; onChange: () => void;
}) {
  const current = documents.find((document) => document.kind === kind);
  return (
    <div className={"fm-doc" + (current ? " is-done" : "")}>
      <div className="fm-doc-head">
        <span className="fm-doc-icon"><Icon name={current ? "checkCircle" : "file"} /></span>
        <div>
          <p className="fm-doc-title">{title} {optional ? <Chip>Optional</Chip> : current ? <Chip tone="success">Uploaded</Chip> : <Chip tone="warning">Required</Chip>}</p>
          <p className="fm-muted">{current ? <a href={documentUrl(current.id)} target="_blank" rel="noreferrer">{current.name}</a> : hint}</p>
        </div>
      </div>
      {editable && (
        <div className="fm-doc-actions">
          <UploadButton kind={kind} label={current ? "Replace" : "Take photo"} capture accept={accept ?? "image/*"} onUploaded={onChange} />
          {!current && <UploadButton kind={kind} label="Upload file" accept={accept ?? "image/*,application/pdf"} onUploaded={onChange} />}
        </div>
      )}
    </div>
  );
}

function IdentityStep({ data }: { data: Data }) {
  const refresh = () => void reload(paths.documents, paths.application);
  return (
    <StepFrame index={2} canContinue={complete("identity", data)}>
      <p className="fm-lede">Required for company purchase orders and direct bank settlements.</p>
      <Notice tone="brand" icon="shield" title="Mask your Aadhaar number">
        If you use Aadhaar, upload a masked Aadhaar that shows only the last 4 digits. A voter ID or ration card also works.
      </Notice>
      <DocumentSlot kind="identity_front" title="Identity proof — front" hint="A clear photo of the front side." documents={data.documents} onChange={refresh} />
      <DocumentSlot kind="identity_back" title="Identity proof — back" hint="A clear photo of the back side." documents={data.documents} onChange={refresh} />
      <DocumentSlot kind="pan" title="PAN card" hint="Helps with higher-value settlements." optional documents={data.documents} onChange={refresh} />
      <p className="fm-muted fm-small"><Icon name="shield" size={14} /> Your documents are visible only to the Farm2Apartment onboarding and finance team.</p>
    </StepFrame>
  );
}

const irrigation = [
  { value: "borewell", label: "Borewell" }, { value: "drip", label: "Drip irrigation" },
  { value: "canal", label: "Canal" }, { value: "rainfed", label: "Rain-fed" },
];

async function saveFarm(farm: Farm | undefined, body: object) {
  const saved = farm
    ? await request<Farm>(`${paths.farms}${farm.id}/`, { method: "PATCH", body })
    : await request<Farm>(paths.farms, { method: "POST", body });
  await reload(paths.farms, paths.application);
  return saved;
}

function FarmStep({ data }: { data: Data }) {
  const farm = data.farms[0];
  const [values, setValues] = useState({
    name: farm?.name ?? "", area_acres: farm?.area_acres ?? "", farming_type: farm?.farming_type ?? "conventional",
    irrigation: farm?.irrigation ?? [], soil_type: farm?.soil_type ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    setErrors({});
    try {
      await saveFarm(farm, values);
      go("onboarding/location");
    } catch (cause) {
      setErrors(fieldErrors(cause));
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const toggle = (value: string) => setValues((previous) => ({
    ...previous, irrigation: previous.irrigation.includes(value)
      ? previous.irrigation.filter((entry) => entry !== value) : [...previous.irrigation, value],
  }));
  return (
    <StepFrame index={3} onSubmit={() => void save()} busy={busy} error={error} next="Next: pin farm location">
      <p className="fm-lede">Tell us about your land so we can match your harvest with nearby apartment communities.</p>
      <Field label="Farm name" error={errors.name}>{(props) => <input {...props} maxLength={120} required value={values.name} onChange={(event) => setValues({ ...values, name: event.currentTarget.value })} />}</Field>
      <div className="fm-grid-2">
        <Field label="Total farm area (acres)" hint="Cultivable land, e.g. 4.5" error={errors.area_acres}>
          {(props) => <input {...props} inputMode="decimal" required value={values.area_acres} onChange={(event) => setValues({ ...values, area_acres: event.currentTarget.value })} />}
        </Field>
        <Field label="Soil type" optional error={errors.soil_type}>{(props) => <input {...props} maxLength={40} placeholder="e.g. Red loam" value={values.soil_type} onChange={(event) => setValues({ ...values, soil_type: event.currentTarget.value })} />}</Field>
      </div>
      <fieldset className="fm-group">
        <legend>Farming type</legend>
        <div className="fm-chip-row">
          {([["conventional", "Conventional"], ["organic", "Organic / natural"], ["polyhouse", "Polyhouse"]] as const).map(([value, label]) => (
            <label key={value} className={"fm-pill" + (values.farming_type === value ? " is-selected" : "")}>
              <input type="radio" name="farming_type" checked={values.farming_type === value} onChange={() => setValues({ ...values, farming_type: value })} />{label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="fm-group">
        <legend>Irrigation source <span className="fm-optional">(select all that apply)</span></legend>
        <div className="fm-chip-row">
          {irrigation.map((option) => (
            <label key={option.value} className={"fm-pill" + (values.irrigation.includes(option.value) ? " is-selected" : "")}>
              <input type="checkbox" checked={values.irrigation.includes(option.value)} onChange={() => toggle(option.value)} />{option.label}
            </label>
          ))}
        </div>
      </fieldset>
    </StepFrame>
  );
}

export function LocationFields({ farm, hub, onSaved, submitLabel = "Confirm farm location" }: {
  farm: Farm; hub: Application["hub"]; onSaved: () => void; submitLabel?: string;
}) {
  const [latitude, setLatitude] = useState(farm.latitude ?? "");
  const [longitude, setLongitude] = useState(farm.longitude ?? "");
  const [region, setRegion] = useState(farm.region || farm.village);
  const [locating, setLocating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function locate() {
    if (!navigator.geolocation) {
      setError("This browser cannot read your location. Enter the coordinates from a map app instead.");
      return;
    }
    setLocating(true);
    setError("");
    navigator.geolocation.getCurrentPosition((position) => {
      setLatitude(position.coords.latitude.toFixed(5));
      setLongitude(position.coords.longitude.toFixed(5));
      setLocating(false);
    }, () => {
      setLocating(false);
      setError("We could not read your location. Allow location access, stand at your farm, or enter the coordinates.");
    }, { enableHighAccuracy: true, timeout: 15000 });
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await saveFarm(farm, { latitude: latitude || null, longitude: longitude || null, region });
      onSaved();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const pinned = latitude && longitude;
  return (
    <form className="fm-form" onSubmit={save} noValidate>
      <fieldset className="fm-fieldset" disabled={busy}>
        <div className="fm-map" aria-hidden={!pinned}>
          <span className="fm-map-pin"><Icon name="pin" size={28} /></span>
          <p>{pinned ? `${Number(latitude).toFixed(4)}° N, ${Number(longitude).toFixed(4)}° E` : "No location pinned yet"}</p>
          {pinned && <a href={`https://www.google.com/maps?q=${latitude},${longitude}`} target="_blank" rel="noreferrer">Check on a map</a>}
        </div>
        <button type="button" className="fm-button fm-button--outline fm-button--block" onClick={locate} disabled={locating}>
          <Icon name="locate" size={18} />{locating ? "Reading GPS…" : "Use current GPS location"}
        </button>
        <p className="fm-muted fm-small">Stand inside your farm plot for the most accurate pin.</p>
        <div className="fm-grid-2">
          <Field label="Latitude">{(props) => <input {...props} inputMode="decimal" value={latitude} onChange={(event) => setLatitude(event.currentTarget.value)} />}</Field>
          <Field label="Longitude">{(props) => <input {...props} inputMode="decimal" value={longitude} onChange={(event) => setLongitude(event.currentTarget.value)} />}</Field>
        </div>
        <Field label="Region" optional hint="Mandal and district, e.g. Chevella Mandal, Ranga Reddy">
          {(props) => <input {...props} maxLength={160} value={region} onChange={(event) => setRegion(event.currentTarget.value)} />}
        </Field>
        {farm.hub_distance_km !== null && (
          <Notice tone={farm.within_radius ? "success" : "warning"} icon="pin">
            {farm.hub_distance_km} km from {hub.name || "the collection hub"}
            {farm.within_radius ? ` · within the ${hub.radius_km} km procurement area` : ` · outside the ${hub.radius_km} km procurement area; our team will confirm pickup options`}
          </Notice>
        )}
      </fieldset>
      <ErrorLine text={error} />
      <button type="submit" className="fm-button fm-button--primary fm-button--block" disabled={busy || !pinned}>{busy ? "Saving…" : submitLabel}</button>
    </form>
  );
}

function LocationStep({ data }: { data: Data }) {
  const farm = data.farms[0];
  if (!farm) {
    return <StepFrame index={4} canContinue={false}><Notice tone="warning">Register your farm first.</Notice><Link to="onboarding/farm">Go to farm details</Link></StepFrame>;
  }
  return (
    <Page title="Pin your exact farm plot" eyebrow="Farm location" back={{ to: "onboarding/farm", label: "Back" }}>
      <Steps step={5} total={steps.length} />
      <LocationFields farm={farm} hub={data.application.hub} onSaved={() => go("onboarding/crops")} />
    </Page>
  );
}

export function CropFields({ farm, onSaved, submitLabel = "Continue" }: { farm: Farm; onSaved: () => void; submitLabel?: string }) {
  const [selected, setSelected] = useState(() => new Map(farm.crops.map((entry) => [entry.crop, entry.acres])));
  const [custom, setCustom] = useState("");
  const [season, setSeason] = useState(farm.season);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const names = [...new Set([...cropChoices.map((entry) => entry.name), ...selected.keys()])];
  const total = [...selected.values()].reduce((sum, acres) => sum + (Number(acres) || 0), 0);
  function toggle(name: string) {
    setSelected((previous) => {
      const next = new Map(previous);
      if (next.has(name)) next.delete(name); else next.set(name, "");
      return next;
    });
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ([...selected.values()].some((acres) => !(Number(acres) > 0))) {
      setError("Enter the acres for each crop you selected.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await saveFarm(farm, { crops: [...selected].map(([crop, acres]) => ({ crop, acres })), season });
      onSaved();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="fm-form" onSubmit={save} noValidate>
      <fieldset className="fm-fieldset" disabled={busy}>
        <fieldset className="fm-group">
          <legend>Select crops <Chip tone="brand">{selected.size} selected</Chip></legend>
          <div className="fm-crop-grid">
            {names.map((name) => {
              const note = cropChoices.find((entry) => entry.name === name)?.note;
              return (
                <label key={name} className={"fm-crop" + (selected.has(name) ? " is-selected" : "")}>
                  <input type="checkbox" checked={selected.has(name)} onChange={() => toggle(name)} />
                  <strong>{name}</strong>{note && <span className="fm-muted">{note}</span>}
                </label>
              );
            })}
          </div>
          <div className="fm-inline-add">
            <Field label="Another crop" optional>{(props) => <input {...props} maxLength={60} value={custom} onChange={(event) => setCustom(event.currentTarget.value)} />}</Field>
            <button type="button" className="fm-button fm-button--outline" disabled={!custom.trim()} onClick={() => {
              toggle(custom.trim());
              setCustom("");
            }}>Add</button>
          </div>
        </fieldset>
        {selected.size > 0 && (
          <fieldset className="fm-group">
            <legend>Acreage for each crop</legend>
            <p className="fm-muted fm-small">Farm area: {Number(farm.area_acres)} acres · allocated: {total.toFixed(2)} acres</p>
            {[...selected].map(([crop, acres]) => (
              <Field key={crop} label={`${crop} (acres)`}>
                {(props) => <input {...props} inputMode="decimal" value={acres}
                  onChange={(event) => { const next = event.currentTarget.value; setSelected((previous) => new Map(previous).set(crop, next)); }} />}
              </Field>
            ))}
          </fieldset>
        )}
        <fieldset className="fm-group">
          <legend>Primary harvest season</legend>
          <div className="fm-choice-row">
            {([["kharif", "Kharif", "Jun – Oct"], ["rabi", "Rabi", "Nov – Mar"], ["year_round", "Year-round", "All seasons"]] as const).map(([value, label, note]) => (
              <label key={value} className={"fm-choice fm-choice--small" + (season === value ? " is-selected" : "")}>
                <input type="radio" name="season" checked={season === value} onChange={() => setSeason(value)} />
                <span><strong>{label}</strong><span className="fm-muted">{note}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
      </fieldset>
      <ErrorLine text={error} />
      <button type="submit" className="fm-button fm-button--primary fm-button--block" disabled={busy || selected.size === 0}>{busy ? "Saving…" : submitLabel}</button>
    </form>
  );
}

function CropsStep({ data }: { data: Data }) {
  const farm = data.farms[0];
  return (
    <Page title="What crops do you grow?" eyebrow="Farm profile" back={{ to: "onboarding/location", label: "Back" }}>
      <Steps step={6} total={steps.length} />
      {farm ? <CropFields farm={farm} onSaved={() => go("onboarding/photos")} />
        : <Notice tone="warning">Register your farm first. <Link to="onboarding/farm">Go to farm details</Link></Notice>}
    </Page>
  );
}

export function FarmPhotos({ farm, documents, onChange, editable = true }: { farm: Farm; documents: Doc[]; onChange: () => void; editable?: boolean }) {
  const photos = documents.filter((document) => document.kind === "farm_photo" && document.farm_id === farm.id);
  const [error, setError] = useState("");
  async function remove(id: number) {
    setError("");
    try {
      await request(`${paths.documents}${id}/`, { method: "DELETE" });
      onChange();
    } catch (cause) {
      setError(message(cause));
    }
  }
  return (
    <div className="fm-stack">
      <div className="fm-photo-grid">
        {photos.map((photo, index) => (
          <figure key={photo.id} className="fm-photo">
            <Thumb id={photo.id} alt={`Farm photo ${index + 1} of ${farm.name}`} />
            <figcaption><Chip tone="success" icon="check">Photo {index + 1}</Chip>
              {editable && <button type="button" className="fm-icon-button" aria-label={`Remove farm photo ${index + 1}`} onClick={() => void remove(photo.id)}><Icon name="trash" size={16} /></button>}
            </figcaption>
          </figure>
        ))}
        {editable && photos.length < 6 && (
          <div className="fm-photo fm-photo--add">
            <UploadButton kind="farm_photo" label="Take photo" capture accept="image/*" links={{ farm_id: farm.id }} onUploaded={onChange} variant="primary" />
            <UploadButton kind="farm_photo" label="From gallery" accept="image/*" links={{ farm_id: farm.id }} onUploaded={onChange} />
          </div>
        )}
      </div>
      <ErrorLine text={error} />
    </div>
  );
}

function PhotosStep({ data }: { data: Data }) {
  const farm = data.farms[0];
  const count = data.documents.filter((document) => document.kind === "farm_photo").length;
  return (
    <StepFrame index={6} canContinue={count >= 2}>
      <p className="fm-lede">Take 2–3 clear photos of your farm plot and current crops for verification.</p>
      <p className="fm-progress-text"><strong>{count} of 2</strong> required photos added</p>
      {farm ? <FarmPhotos farm={farm} documents={data.documents} onChange={() => void reload(paths.documents, paths.application)} />
        : <Notice tone="warning">Register your farm first.</Notice>}
      <Notice tone="info" title="Photo tips">Capture photos in daylight without heavy shadows, with crop leaves and plot boundaries visible.</Notice>
    </StepFrame>
  );
}

export function BankForm({ onSaved, submitLabel = "Save bank details", onCancel }: { onSaved: (account: PayoutAccount) => void; submitLabel?: string; onCancel?: () => void }) {
  const [values, setValues] = useState({ holder_name: "", bank_name: "", account_number: "", confirm_account_number: "", ifsc: "", upi_id: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mismatch = values.confirm_account_number !== "" && values.confirm_account_number !== values.account_number;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setErrors({});
    try {
      const account = await request<PayoutAccount>(paths.accounts, { method: "POST", body: values });
      await reload(paths.accounts, paths.application);
      onSaved(account);
    } catch (cause) {
      setErrors(fieldErrors(cause));
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const input = (key: keyof typeof values, extra: InputHTMLAttributes<HTMLInputElement> = {}) => (props: FieldProps) => (
    <input {...props} {...extra} value={values[key]} onChange={(event) => {
      const value = key === "ifsc" ? event.currentTarget.value.toUpperCase() : key.includes("account_number") ? event.currentTarget.value.replace(/\D/g, "") : event.currentTarget.value;
      setValues((previous) => ({ ...previous, [key]: value }));
    }} />
  );
  return (
    <form className="fm-form" onSubmit={save} noValidate>
      <fieldset className="fm-fieldset" disabled={busy}>
        <Field label="Account holder name" error={errors.holder_name}>{input("holder_name", { maxLength: 120, autoComplete: "name" })}</Field>
        <Field label="Bank name" error={errors.bank_name}>{input("bank_name", { maxLength: 80 })}</Field>
        <Field label="Account number" error={errors.account_number}>{input("account_number", { inputMode: "numeric", maxLength: 18, autoComplete: "off" })}</Field>
        <Field label="Confirm account number" error={errors.confirm_account_number || (mismatch ? "Account numbers do not match." : undefined)}>
          {input("confirm_account_number", { inputMode: "numeric", maxLength: 18, autoComplete: "off" })}
        </Field>
        <Field label="IFSC code" hint="11 characters, printed on your passbook or cheque." error={errors.ifsc}>{input("ifsc", { maxLength: 11, autoCapitalize: "characters" })}</Field>
        <Field label="UPI ID" optional hint="A backup for small payouts if bank transfer is unavailable." error={errors.upi_id}>{input("upi_id", { maxLength: 96, inputMode: "email" })}</Field>
      </fieldset>
      <p className="fm-muted fm-small"><Icon name="shield" size={14} /> Our finance team verifies the account before relying on it for payouts.</p>
      <ErrorLine text={error} />
      <div className="fm-actions">
        {onCancel && <button type="button" className="fm-button fm-button--outline" onClick={onCancel}>Cancel</button>}
        <button type="submit" className="fm-button fm-button--primary" disabled={busy || mismatch}>{busy ? "Saving…" : submitLabel}</button>
      </div>
    </form>
  );
}

function BankStep({ data }: { data: Data }) {
  const account = data.accounts[0];
  return (
    <Page title="Bank account for direct payouts" eyebrow="Direct farm-to-bank settlement" back={{ to: "onboarding/photos", label: "Back" }}>
      <Steps step={8} total={steps.length} />
      {account ? (
        <>
          <Card>
            <div className="fm-row"><span className="fm-kpi-icon"><Icon name="bank" /></span>
              <div><p className="fm-strong">{account.bank_name}</p><p className="fm-muted">{account.holder_name} · {account.account_number} · {account.ifsc}</p></div>
            </div>
          </Card>
          <div className="fm-actions">
            <button type="button" className="fm-button fm-button--primary fm-button--block" onClick={() => go("onboarding/documents")}>Continue<Icon name="forward" size={18} /></button>
          </div>
        </>
      ) : <BankForm onSaved={() => go("onboarding/documents")} />}
    </Page>
  );
}

function DocumentsStep({ data }: { data: Data }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = () => void reload(paths.documents, paths.application);
  async function submit() {
    setBusy(true);
    setError("");
    try {
      store(paths.application, await request<Application>("supplier/application/submit/", { method: "POST", body: {} }));
      go("onboarding", { replace: true });
    } catch (cause) {
      await refreshApplication();
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const missing = data.application.missing;
  return (
    <StepFrame index={8} onSubmit={() => void submit()} busy={busy} error={error} next="Submit application for verification" canContinue={missing.length === 0}>
      <p className="fm-lede">Upload your land record and a bank proof. Our team reviews applications within one working day.</p>
      <DocumentSlot kind="land_record" title="Land ownership / Pattadar passbook" hint="Or your lease agreement (photo or PDF)." documents={data.documents} onChange={refresh} />
      <DocumentSlot kind="bank_proof" title="Cancelled cheque or passbook front page" hint="Must show the account number and IFSC." documents={data.documents} onChange={refresh} />
      <DocumentSlot kind="certificate" title="Organic or FPO certificate" hint="Helps buyers trust your produce." optional documents={data.documents} onChange={refresh} />
      {missing.length > 0 && (
        <Notice tone="warning" title="Still needed before you submit">
          <ul className="fm-list">{missing.map((key) => <li key={key}>{missingLabels[key] ?? key}</li>)}</ul>
        </Notice>
      )}
    </StepFrame>
  );
}

function Overview({ data }: { data: Data }) {
  const { application } = data;
  const firstOpen = steps.find((step) => !complete(step.key, data));
  if (application.status === "pending" && application.submitted_at) {
    return (
      <Page title="Verification in progress" eyebrow="Under review" lede="Our team is reviewing your farm details and bank account. This usually takes one working day.">
        <Card label="Onboarding status">
          <Timeline label="Onboarding status" items={[
            { title: "Application submitted", detail: "Identity, land record, farm and bank details received.", state: "done" },
            { title: "Farm & collection check", detail: "We verify crop readiness and the distance to the collection hub.", state: "current" },
            { title: "Account activation", detail: "You'll receive company purchase orders and direct bank payouts.", state: "upcoming" },
          ]} />
        </Card>
        <Card>
          <p className="fm-strong">{farmerName(application)}</p>
          <p className="fm-muted">{data.farms.length} farm{data.farms.length === 1 ? "" : "s"} · {data.documents.length} documents · {data.accounts.length} bank account{data.accounts.length === 1 ? "" : "s"}</p>
        </Card>
      </Page>
    );
  }
  return (
    <Page title={application.status === "returned" ? "Verification needs attention" : "Become a Farm2Apartment partner"}
      eyebrow={application.status === "returned" ? "Action required" : "Farmer onboarding"}
      lede="Complete each step. Your progress is saved as you go.">
      {application.status === "returned" && (
        <Notice tone="danger" title="What to fix">
          {application.review_reason || "Our team asked for changes to your application."}
          <p className="fm-small">Update the steps below, then submit again. We review resubmissions within one working day.</p>
        </Notice>
      )}
      <Card label="Onboarding steps" className="fm-checklist">
        <ol>
          {steps.map((step, index) => {
            const done = complete(step.key, data);
            return (
              <li key={step.key}>
                <Link to={"onboarding/" + step.key} className={done ? "is-done" : undefined}>
                  <span className="fm-check-icon">{done ? <Icon name="check" size={16} /> : index + 1}</span>
                  <span className="fm-check-text"><strong>{step.title}</strong><span className="fm-muted">{done ? "Done" : "To do"}</span></span>
                  <Icon name="chevron" size={18} />
                </Link>
              </li>
            );
          })}
        </ol>
      </Card>
      <div className="fm-actions">
        {firstOpen
          ? <Link className="fm-button fm-button--primary fm-button--block" to={"onboarding/" + firstOpen.key}>Continue: {firstOpen.title}<Icon name="forward" size={18} /></Link>
          : <Link className="fm-button fm-button--primary fm-button--block" to="onboarding/documents">Review and submit<Icon name="forward" size={18} /></Link>}
      </div>
    </Page>
  );
}

export default function Onboarding({ application, route }: { application: Application; route: string[] }) {
  const loaded = useOnboardingData(application);
  if (loaded === null) return <div className="fm-solo"><Loading what="your application" /></div>;
  if ("error" in loaded) return <div className="fm-solo"><ErrorLine text={loaded.error} retry={loaded.retry} /></div>;
  const key = route[0] === "onboarding" ? route[1] : undefined;
  const locked = !application.editable;
  const pages: Record<string, (props: { data: Data }) => ReactNode> = {
    type: TypeStep, details: DetailsStep, identity: IdentityStep, farm: FarmStep, location: LocationStep,
    crops: CropsStep, photos: PhotosStep, bank: BankStep, documents: DocumentsStep,
  };
  const Step = key && !locked ? pages[key] : undefined;
  return (
    <div className="fm-solo">
      <div className="fm-solo-head">
        <span className="fm-side-mark"><Icon name="sprout" /></span>
        <p className="fm-topbar-name">{farmerName(application)}</p>
        <Chip tone={application.status === "returned" ? "danger" : application.submitted_at ? "warning" : "brand"}>
          {application.status === "returned" ? "Needs changes" : application.submitted_at ? "Under review" : "Onboarding"}
        </Chip>
      </div>
      {Step ? <Step data={loaded} /> : <Overview data={loaded} />}
    </div>
  );
}
