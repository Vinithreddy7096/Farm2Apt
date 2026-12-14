import { useRef, useState, type FormEvent } from "react";
import {
  documentUrl, harvestDay, message, poNumber, qty, request, todayIso,
  type Application, type Doc, type Farm, type FarmerOffer, type FarmerOrder, type Language, type PayoutAccount, type Ticket,
} from "./api";
import { BankForm, CropFields, FarmPhotos, LocationFields } from "./Onboarding";
import { go, Link } from "./router";
import { paths, reload, store, useResource } from "./store";
import { Card, Chip, Empty, ErrorLine, Facts, Field, Icon, Loading, Notice, Page, Tabs, type IconName, type Tone } from "./ui";

const farmingLabel = { conventional: "Conventional", organic: "Organic", polyhouse: "Polyhouse" };
const languageNames: Record<Language, [string, string, string]> = {
  en: ["En", "English", "Default"], hi: ["हि", "हिन्दी (Hindi)", "फसल और ऑर्डर की जानकारी"], te: ["తె", "తెలుగు (Telugu)", "పంట మరియు ఆర్డర్ వివరాలు"],
};

export function Account({ application }: { application: Application }) {
  const farms = useResource<Farm[]>(paths.farms);
  const total = (farms.data ?? []).reduce((sum, farm) => sum + Number(farm.area_acres), 0);
  const links: Array<{ to: string; icon: IconName; title: string; note: string }> = [
    { to: "account/bank", icon: "bank", title: "Bank accounts", note: "Payout account and backup UPI" },
    { to: "account/calendar", icon: "calendar", title: "Crop calendar", note: "Harvest windows and pickups" },
    { to: "account/preferences", icon: "globe", title: "Language & notifications", note: `${languageNames[application.language][1]} · alerts ${application.notify_new_orders || application.notify_pickup || application.notify_settlements ? "on" : "off"}` },
    { to: "account/help", icon: "help", title: "Help center", note: "Guides on grading, orders and payouts" },
    { to: "account/support", icon: "chat", title: "Support", note: "Message the Farm2Apartment team" },
  ];
  return (
    <Page title="Account" wide>
      <Card label="Profile" className="fm-profile">
        <span className="fm-avatar" aria-hidden="true">{(application.full_name || "F").slice(0, 1).toUpperCase()}</span>
        <div>
          <h2>{application.full_name || "Farmer partner"}</h2>
          <p className="fm-muted">+91 {application.mobile || "—"} · {[application.village, application.district].filter(Boolean).join(", ") || "Location not set"}</p>
          <p className="fm-chip-row">
            <Chip tone={application.status === "approved" ? "success" : "danger"} icon="shield">{application.status === "approved" ? "Verified partner" : "Account paused"}</Chip>
            {application.supplier_type === "fpo" && <Chip tone="brand">{application.fpo_name || "FPO"}</Chip>}
            <Chip>{total ? `${total.toLocaleString("en-IN")} total acres` : "No farms"}</Chip>
          </p>
        </div>
      </Card>
      <section className="fm-section" aria-labelledby="farms-title">
        <div className="fm-section-head">
          <h2 id="farms-title">My farms {farms.data && <Chip>{farms.data.length}</Chip>}</h2>
          <Link className="fm-button fm-button--outline" to="account/farms/new"><Icon name="plus" size={18} />Add another farm</Link>
        </div>
        <ErrorLine text={farms.error} retry={() => void farms.retry()} />
        {!farms.data && !farms.error && <Loading what="your farms" />}
        <div className="fm-card-grid">
          {farms.data?.map((farm) => (
            <Card key={farm.id} label={farm.name} className="fm-farm">
              <div className="fm-produce-top">
                {farm.is_primary && <Chip tone="brand">Primary</Chip>}
                {farm.farming_type !== "conventional" && <Chip tone="success">{farmingLabel[farm.farming_type]}</Chip>}
              </div>
              <h3>{farm.name}</h3>
              <p className="fm-muted">{Number(farm.area_acres)} acres{farm.village || farm.region ? ` · ${farm.village || farm.region}` : ""}</p>
              <Facts rows={[
                ["Soil type", farm.soil_type || "—"],
                ["Active crops", farm.crops.map((entry) => entry.crop).join(", ") || "—"],
                ...(farm.hub_distance_km !== null ? [["To the hub", `${farm.hub_distance_km} km`] as [string, string]] : []),
              ]} />
              <Link className="fm-button fm-button--outline" to={`account/farms/${farm.id}`}>Manage farm</Link>
            </Card>
          ))}
        </div>
      </section>
      <Card label="Settings and help">
        <ul className="fm-links">
          {links.map((link) => (
            <li key={link.to}><Link to={link.to}><Icon name={link.icon} /><span><strong>{link.title}</strong><span className="fm-muted">{link.note}</span></span><Icon name="chevron" /></Link></li>
          ))}
        </ul>
      </Card>
    </Page>
  );
}

export function FarmEditor({ id }: { id?: number }) {
  const farms = useResource<Farm[]>(paths.farms);
  const documents = useResource<Doc[]>(paths.documents);
  const application = useResource<Application>(paths.application);
  const [values, setValues] = useState<{ name: string; area_acres: string; farming_type: Farm["farming_type"]; soil_type: string; village: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  if (!farms.data || !documents.data || !application.data) {
    const problem = farms.error || documents.error || application.error;
    return problem ? <ErrorLine text={problem} retry={() => void reload(paths.farms, paths.documents)} /> : <Loading what="your farm" />;
  }
  const farm = id ? farms.data.find((entry) => entry.id === id) : undefined;
  if (id && !farm) return <Page title="Farm not found" back={{ to: "account", label: "Account" }}><Empty title="This farm is not on your account." /></Page>;
  const current = values ?? {
    name: farm?.name ?? "", area_acres: farm?.area_acres ?? "", farming_type: farm?.farming_type ?? "conventional",
    soil_type: farm?.soil_type ?? "", village: farm?.village ?? "",
  };
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = farm
        ? await request<Farm>(`${paths.farms}${farm.id}/`, { method: "PATCH", body: current })
        : await request<Farm>(paths.farms, { method: "POST", body: current });
      await reload(paths.farms);
      setValues(undefined);
      if (farm) setNotice("Farm details saved.");
      else go(`account/farms/${saved.id}`, { replace: true });
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  async function makePrimary() {
    try {
      await request(`${paths.farms}${farm!.id}/`, { method: "PATCH", body: { is_primary: true } });
      await reload(paths.farms);
    } catch (cause) {
      setError(message(cause));
    }
  }
  async function remove() {
    try {
      await request(`${paths.farms}${farm!.id}/`, { method: "DELETE" });
      await reload(paths.farms, paths.documents);
      go("account");
    } catch (cause) {
      setError(message(cause));
    }
  }
  const set = (key: keyof typeof current) => (event: { currentTarget: { value: string } }) => {
    const next = event.currentTarget.value;
    setValues({ ...current, [key]: next });
  };
  return (
    <Page title={farm ? farm.name : "Add another farm"} eyebrow="Manage farm" back={{ to: "account", label: "Account" }}>
      <Card label="Farm details">
        <h2>Farm details</h2>
        <form className="fm-form" onSubmit={save}>
          <fieldset className="fm-fieldset" disabled={busy}>
            <Field label="Farm name">{(props) => <input {...props} required maxLength={120} value={current.name} onChange={set("name")} />}</Field>
            <div className="fm-grid-2">
              <Field label="Area (acres)">{(props) => <input {...props} required inputMode="decimal" value={current.area_acres} onChange={set("area_acres")} />}</Field>
              <Field label="Farming type">{(props) => (
                <select {...props} value={current.farming_type} onChange={(event) => setValues({ ...current, farming_type: event.currentTarget.value as Farm["farming_type"] })}>
                  {Object.entries(farmingLabel).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              )}</Field>
            </div>
            <div className="fm-grid-2">
              <Field label="Village" optional>{(props) => <input {...props} maxLength={120} value={current.village} onChange={set("village")} />}</Field>
              <Field label="Soil type" optional>{(props) => <input {...props} maxLength={40} value={current.soil_type} onChange={set("soil_type")} />}</Field>
            </div>
          </fieldset>
          <ErrorLine text={error} />
          {notice && <p className="fm-success-line" role="status"><Icon name="checkCircle" size={18} />{notice}</p>}
          <button type="submit" className="fm-button fm-button--primary" disabled={busy}>{busy ? "Saving…" : farm ? "Save details" : "Add farm"}</button>
        </form>
      </Card>
      {farm && (
        <>
          <Card label="Location"><h2>Location</h2><LocationFields farm={farm} hub={application.data.hub} submitLabel="Save location" onSaved={() => setNotice("Location saved.")} /></Card>
          <Card label="Crops"><h2>Crops & season</h2><CropFields farm={farm} submitLabel="Save crops" onSaved={() => setNotice("Crops saved.")} /></Card>
          <Card label="Farm photos"><h2>Farm photos</h2><FarmPhotos farm={farm} documents={documents.data} onChange={() => void reload(paths.documents, paths.farms)} /></Card>
          <div className="fm-actions fm-actions--split">
            {!farm.is_primary && <button type="button" className="fm-button fm-button--outline" onClick={() => void makePrimary()}>Make primary farm</button>}
            {farms.data.length > 1 && (confirmRemove
              ? <button type="button" className="fm-button fm-button--danger" onClick={() => void remove()}>Confirm: remove {farm.name}</button>
              : <button type="button" className="fm-button fm-button--ghost-danger" onClick={() => setConfirmRemove(true)}>Remove farm</button>)}
          </div>
        </>
      )}
    </Page>
  );
}

const accountTone: Record<PayoutAccount["status"], Tone> = { pending: "warning", verified: "success", rejected: "danger" };
const accountLabel: Record<PayoutAccount["status"], string> = { pending: "Verification pending", verified: "Verified", rejected: "Rejected" };

export function BankAccounts({ application }: { application: Application }) {
  const { data, error, retry } = useResource<PayoutAccount[]>(paths.accounts);
  const [adding, setAdding] = useState(false);
  const [editingUpi, setEditingUpi] = useState<number>();
  const [upi, setUpi] = useState("");
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  async function update(account: PayoutAccount, body: object, done: string) {
    setProblem("");
    setNotice("");
    try {
      await request(`${paths.accounts}${account.id}/`, { method: "PATCH", body });
      await reload(paths.accounts);
      setEditingUpi(undefined);
      setNotice(done);
    } catch (cause) {
      setProblem(message(cause));
    }
  }
  async function remove(account: PayoutAccount) {
    setProblem("");
    try {
      await request(`${paths.accounts}${account.id}/`, { method: "DELETE" });
      await reload(paths.accounts);
    } catch (cause) {
      setProblem(message(cause));
    }
  }
  return (
    <Page title="Bank account management" eyebrow="Payments" lede="Manage your verified payout account and backup UPI ID for harvest settlements." back={{ to: "account", label: "Account" }}>
      <ErrorLine text={error} retry={() => void retry()} />
      {!data && !error && <Loading what="bank accounts" />}
      {data?.map((account) => (
        <Card key={account.id} label={account.bank_name} className={account.is_primary ? "fm-bank fm-bank--primary" : "fm-bank"}>
          <div className="fm-po-head">
            <div className="fm-row"><span className="fm-kpi-icon fm-kpi-icon--brand"><Icon name="bank" /></span>
              <div><p className="fm-strong">{account.bank_name}</p><p className="fm-mono">{account.account_number}</p></div></div>
            <div className="fm-chip-col">{account.is_primary && <Chip tone="brand">Primary</Chip>}<Chip tone={accountTone[account.status]}>{accountLabel[account.status]}</Chip></div>
          </div>
          <Facts rows={[["IFSC code", account.ifsc], ["Account holder", account.holder_name], ["Backup UPI ID", account.upi_id || "Not added"], ["Settlement mode", "Bank transfer (NEFT / IMPS)"]]} />
          {account.status === "rejected" && account.review_reason && <Notice tone="danger" title="Why it was rejected">{account.review_reason}</Notice>}
          {editingUpi === account.id ? (
            <form className="fm-form" onSubmit={(event) => { event.preventDefault(); void update(account, { upi_id: upi }, "UPI ID updated. Finance will verify it again."); }}>
              <Field label="New UPI ID (VPA)" hint="Changing it pauses verification until finance checks it.">{(props) => <input {...props} inputMode="email" maxLength={96} value={upi} onChange={(event) => setUpi(event.currentTarget.value)} />}</Field>
              <div className="fm-actions fm-actions--split">
                <button type="button" className="fm-button fm-button--outline" onClick={() => setEditingUpi(undefined)}>Cancel</button>
                <button type="submit" className="fm-button fm-button--primary">Save UPI ID</button>
              </div>
            </form>
          ) : (
            <div className="fm-actions fm-actions--split">
              <button type="button" className="fm-button fm-button--outline" onClick={() => { setEditingUpi(account.id); setUpi(account.upi_id); }}>Update UPI ID</button>
              {!account.is_primary && account.status === "verified" && <button type="button" className="fm-button fm-button--ghost" onClick={() => void update(account, { is_primary: true }, "Payout account changed.")}>Make primary</button>}
              {!account.is_primary && <button type="button" className="fm-button fm-button--ghost-danger" onClick={() => void remove(account)}>Remove</button>}
            </div>
          )}
        </Card>
      ))}
      <ErrorLine text={problem} />
      {notice && <p className="fm-success-line" role="status"><Icon name="checkCircle" size={18} />{notice}</p>}
      {application.status === "approved" && (adding
        ? <Card label="Add new bank account"><h2>Add new bank account</h2><BankForm submitLabel="Verify & save" onCancel={() => setAdding(false)} onSaved={() => { setAdding(false); setNotice("Account added. Finance verifies it before it can receive payouts."); }} /></Card>
        : (data?.length ?? 0) < 3 && <button type="button" className="fm-button fm-button--outline fm-button--block" onClick={() => setAdding(true)}><Icon name="plus" size={18} />Add new bank account</button>)}
      <Notice tone="brand" icon="shield" title="Security & payout policy">
        Payouts go only to a verified primary account. Adding an account or changing a UPI ID is checked by our finance team before the next payout uses it.
      </Notice>
    </Page>
  );
}

function monthWeeks(offset: number) {
  const now = new Date();
  const first = new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset, 1));
  const days = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const iso = (day: number) => new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), day)).toISOString().slice(0, 10);
  const weeks = [[1, 7], [8, 14], [15, 21], [22, days]].map(([start, end]) => ({ start: iso(start), end: iso(end) }));
  return { label: first.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }), weeks };
}

export function CropCalendar() {
  const farms = useResource<Farm[]>(paths.farms);
  const offers = useResource<FarmerOffer[]>(paths.offers);
  const orders = useResource<FarmerOrder[]>(paths.orders);
  const [offset, setOffset] = useState(0);
  const month = monthWeeks(offset);
  const today = todayIso();
  const crops = [...new Map((farms.data ?? []).flatMap((farm) => farm.crops.map((entry) => [entry.crop, { ...entry, farm: farm.name }] as const))).values()];
  const live = (offers.data ?? []).filter((offer) => offer.state !== "declined" && offer.state !== "withdrawn");
  const names = [...new Set([...crops.map((entry) => entry.crop), ...live.map((offer) => offer.product)])];
  const overlaps = (start: string, end: string, week: { start: string; end: string }) => start <= week.end && end >= week.start;
  const pickups = (orders.data ?? []).filter((order) => order.pickup_at && ["new", "accepted", "ready"].includes(order.stage));
  const nextPickup = [...pickups].sort((a, b) => a.pickup_at!.localeCompare(b.pickup_at!))[0];
  const harvestingNow = live.filter((offer) => offer.harvest_start <= today && offer.harvest_end >= today);
  return (
    <Page title="Crop calendar" eyebrow="Seasonal planner" lede="Your listed harvest windows and scheduled pickups by week." back={{ to: "account", label: "Account" }} wide
      actions={<Link className="fm-button fm-button--primary" to="produce/new"><Icon name="calendar" size={18} />Schedule harvest supply</Link>}>
      <div className="fm-kpis fm-kpis--3">
        <div className="fm-kpi"><span className="fm-kpi-label">Active crops</span><span className="fm-kpi-value">{names.length}</span><span className="fm-kpi-note">{harvestingNow.length} harvesting now</span></div>
        <div className="fm-kpi"><span className="fm-kpi-label">Next pickup</span><span className="fm-kpi-value fm-kpi-value--sm">{nextPickup ? new Date(nextPickup.pickup_at!).toLocaleString("en-IN", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "None scheduled"}</span><span className="fm-kpi-note">{nextPickup ? poNumber(nextPickup.id) : ""}</span></div>
        <div className="fm-kpi"><span className="fm-kpi-label">Listed this month</span><span className="fm-kpi-value">{qty(live.filter((offer) => month.weeks.some((week) => overlaps(offer.harvest_start, offer.harvest_end, week)) && offer.unit === "kg").reduce((sum, offer) => sum + Number(offer.quantity), 0), "kg")}</span></div>
      </div>
      <Tabs label="Month" value={String(offset)} onChange={(next) => setOffset(Number(next))} options={[0, 1, 2].map((step) => ({ value: String(step), label: monthWeeks(step).label + (step === 0 ? " (current)" : "") }))} />
      {(!farms.data || !offers.data) && <Loading what="your calendar" />}
      {farms.data && offers.data && names.length === 0 && <Empty title="No crops yet" icon="calendar">Add crops to your farm or list produce to see them here.</Empty>}
      {names.length > 0 && (
        <div className="fm-calendar" role="table" aria-label={`Harvest calendar for ${month.label}`}>
          <div role="row" className="fm-calendar-row fm-calendar-row--head">
            <span role="columnheader">Crop</span>
            {month.weeks.map((week, index) => <span role="columnheader" key={week.start}>Week {index + 1}<span className="fm-muted">{Number(week.start.slice(8))}–{Number(week.end.slice(8))}</span></span>)}
          </div>
          {names.map((name) => {
            const plot = crops.find((entry) => entry.crop === name);
            const lots = live.filter((offer) => offer.product === name);
            const orderFor = pickups.filter((order) => order.product === name);
            return (
              <div role="row" className="fm-calendar-row" key={name}>
                <span role="rowheader"><strong>{name}</strong><span className="fm-muted">{plot ? `${plot.farm} · ${Number(plot.acres)} ac` : "Listed produce"}</span>
                  <Link className="fm-link fm-small" to={`produce/new?crop=${encodeURIComponent(name)}`} onClick={(event) => { event.preventDefault(); window.history.pushState(null, "", `/workspaces/farmer/produce/new?crop=${encodeURIComponent(name)}`); go("produce/new", { replace: true }); }}>Schedule</Link>
                </span>
                {month.weeks.map((week) => {
                  const harvest = lots.filter((offer) => overlaps(offer.harvest_start, offer.harvest_end, week));
                  const pickup = orderFor.filter((order) => order.pickup_at!.slice(0, 10) >= week.start && order.pickup_at!.slice(0, 10) <= week.end);
                  return (
                    <span role="cell" key={week.start} className={harvest.length ? "is-harvest" : undefined}>
                      {harvest.map((offer) => <span key={offer.id} className="fm-cal-chip">{qty(offer.quantity, offer.unit)} · {harvestDay(offer.harvest_start).split(",")[0]}</span>)}
                      {pickup.map((order) => <span key={order.id} className="fm-cal-chip fm-cal-chip--pickup"><Icon name="truck" size={12} />{poNumber(order.id)}</span>)}
                      {!harvest.length && !pickup.length && <span className="sr-only">Nothing scheduled</span>}
                    </span>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
      <p className="fm-chip-row fm-small"><span className="fm-cal-chip">Listed harvest</span><span className="fm-cal-chip fm-cal-chip--pickup">Scheduled pickup</span></p>
    </Page>
  );
}

export function Preferences({ application }: { application: Application }) {
  const [values, setValues] = useState({
    language: application.language, notify_new_orders: application.notify_new_orders, notify_pickup: application.notify_pickup,
    notify_settlements: application.notify_settlements, notify_voice_calls: application.notify_voice_calls,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  function preview(code: Language) {
    if (!("speechSynthesis" in window)) return;
    const utterance = new SpeechSynthesisUtterance(languageNames[code][2] === "Default" ? "Farm2Apartment" : languageNames[code][2]);
    utterance.lang = { en: "en-IN", hi: "hi-IN", te: "te-IN" }[code];
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }
  async function save() {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      store(paths.application, await request<Application>(paths.application, { method: "PATCH", body: values }));
      setSaved(true);
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  const toggles: Array<[keyof typeof values, string, string]> = [
    ["notify_new_orders", "New purchase order alerts", "When procurement sends you a new purchase order."],
    ["notify_pickup", "Pickup reminders", "Before the collection team reaches your farm gate."],
    ["notify_settlements", "Bank settlement credited", "When a payout is transferred to your bank account."],
    ["notify_voice_calls", "Voice call reminders", "A morning call in your language on dispatch days."],
  ];
  return (
    <Page title="Language & notifications" eyebrow="Farmer app settings" lede="Choose the language our team uses with you and how you want to hear about harvests, pickups and payouts." back={{ to: "account", label: "Account" }}>
      <fieldset className="fm-group">
        <legend>Preferred language</legend>
        <div className="fm-choice-list">
          {(Object.keys(languageNames) as Language[]).map((code) => {
            const [mark, name, sample] = languageNames[code];
            return (
              <label key={code} className={"fm-choice" + (values.language === code ? " is-selected" : "")} lang={code}>
                <input type="radio" name="language" checked={values.language === code} onChange={() => setValues({ ...values, language: code })} />
                <span className="fm-choice-icon fm-lang">{mark}</span>
                <span><strong>{name}</strong><span className="fm-muted">{sample}</span></span>
                {"speechSynthesis" in window && <button type="button" className="fm-icon-button" aria-label={`Listen to ${name}`} onClick={(event) => { event.preventDefault(); preview(code); }}><Icon name="volume" size={18} /></button>}
              </label>
            );
          })}
        </div>
        <p className="fm-muted fm-small">Screens in the app are in English for now; our support team will call and message you in this language.</p>
      </fieldset>
      <fieldset className="fm-group">
        <legend>Notification preferences</legend>
        <ul className="fm-toggles">
          {toggles.map(([key, title, note]) => (
            <li key={key}>
              <label>
                <span><strong>{title}</strong><span className="fm-muted">{note}</span></span>
                <input type="checkbox" role="switch" checked={Boolean(values[key])} onChange={(event) => setValues({ ...values, [key]: event.currentTarget.checked })} />
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <ErrorLine text={error} />
      {saved && <p className="fm-success-line" role="status"><Icon name="checkCircle" size={18} />Preferences saved.</p>}
      <button type="button" className="fm-button fm-button--primary fm-button--block" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save preferences"}</button>
    </Page>
  );
}

const ticketTone: Record<Ticket["status"], Tone> = { open: "warning", in_review: "info", resolved: "success" };
const ticketLabel: Record<Ticket["status"], string> = { open: "Waiting for reply", in_review: "In review", resolved: "Resolved" };

function Thread({ ticket }: { ticket: Ticket }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const end = useRef<HTMLLIElement>(null);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    setError("");
    try {
      await request(`${paths.tickets}${ticket.id}/messages/`, { method: "POST", body: { body } });
      await reload(paths.tickets);
      setBody("");
      end.current?.scrollIntoView({ block: "end" });
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Page title={ticket.subject} eyebrow={`Request #${ticket.id}${ticket.reason ? ` · ${ticket.reason}` : ""}`} back={{ to: "account/support", label: "Support" }}
      actions={<Chip tone={ticketTone[ticket.status]}>{ticketLabel[ticket.status]}</Chip>}>
      {ticket.order_id && <Link className="fm-link" to={`orders/${ticket.order_id}`}><Icon name="file" size={16} />About {poNumber(ticket.order_id)}</Link>}
      <ol className="fm-chat" aria-label="Conversation">
        {ticket.messages.map((entry) => (
          <li key={entry.id} className={entry.from_staff ? "is-staff" : "is-me"}>
            <span className="fm-chat-who">{entry.from_staff ? "Farm2Apartment support" : "You"}</span>
            <p>{entry.body}</p>
            <time dateTime={entry.created_at}>{new Date(entry.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</time>
          </li>
        ))}
        <li ref={end} aria-hidden="true" className="fm-chat-end" />
      </ol>
      {ticket.attachments.length > 0 && (
        <p className="fm-chip-row">{ticket.attachments.map((id, index) => <a key={id} className="fm-chip fm-chip--neutral" href={documentUrl(id)} target="_blank" rel="noreferrer"><Icon name="file" size={14} />Evidence {index + 1}</a>)}</p>
      )}
      <form className="fm-chat-form" onSubmit={send}>
        <label className="sr-only" htmlFor="fm-reply">Message</label>
        <textarea id="fm-reply" rows={2} maxLength={1000} placeholder={ticket.status === "resolved" ? "Reply to reopen this request" : "Type your message"} value={body} onChange={(event) => setBody(event.currentTarget.value)} />
        <button type="submit" className="fm-button fm-button--primary" disabled={busy || !body.trim()} aria-label="Send message"><Icon name="send" size={18} /></button>
      </form>
      <ErrorLine text={error} />
    </Page>
  );
}

export function Support({ ticketId }: { ticketId?: number }) {
  const { data, error, retry } = useResource<Ticket[]>(paths.tickets);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const key = useRef<string>(undefined);
  if (!data) return error ? <ErrorLine text={error} retry={() => void retry()} /> : <Loading what="your support requests" />;
  if (ticketId) {
    const ticket = data.find((entry) => entry.id === ticketId);
    return ticket ? <Thread ticket={ticket} /> : <Page title="Request not found" back={{ to: "account/support", label: "Support" }}><Empty title="This request is not in your list." /></Page>;
  }
  async function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    key.current ??= crypto.randomUUID();
    try {
      const ticket = await request<Ticket>(paths.tickets, { method: "POST", body: { request_key: key.current, category: "support", subject, body } });
      key.current = undefined;
      await reload(paths.tickets);
      go(`account/support/${ticket.id}`);
    } catch (cause) {
      setProblem(message(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Page title="Farmer support" lede="Message the Farm2Apartment team about pickups, grading, orders or payments." back={{ to: "account", label: "Account" }}>
      <Card label="New message">
        <h2>Start a conversation</h2>
        <form className="fm-form" onSubmit={open}>
          <fieldset className="fm-fieldset" disabled={busy}>
            <Field label="Subject">{(props) => <input {...props} required maxLength={120} placeholder="e.g. Need extra crates for Friday" value={subject} onChange={(event) => setSubject(event.currentTarget.value)} />}</Field>
            <Field label="Message" hint="English, Hindi or Telugu.">{(props) => <textarea {...props} required rows={3} maxLength={1000} value={body} onChange={(event) => setBody(event.currentTarget.value)} />}</Field>
          </fieldset>
          <ErrorLine text={problem} />
          <button type="submit" className="fm-button fm-button--primary" disabled={busy || !subject.trim() || !body.trim()}><Icon name="send" size={18} />{busy ? "Sending…" : "Send"}</button>
        </form>
      </Card>
      <section className="fm-section" aria-labelledby="threads-title">
        <h2 id="threads-title">Your requests</h2>
        {data.length === 0 && <Empty title="No requests yet" icon="chat">Disputes you raise on orders and payments also appear here.</Empty>}
        <ul className="fm-rows">
          {data.map((ticket) => (
            <li key={ticket.id}>
              <Link className="fm-row-card fm-row-link" to={`account/support/${ticket.id}`}>
                <span><span className="fm-strong">{ticket.subject}</span><span className="fm-muted">#{ticket.id} · {ticket.messages.at(-1)?.from_staff ? "Support replied" : "You wrote"} · {new Date(ticket.updated_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span></span>
                <Chip tone={ticketTone[ticket.status]}>{ticketLabel[ticket.status]}</Chip>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </Page>
  );
}

const guides: Array<{ icon: IconName; title: string; text: string; to: string; action: string }> = [
  { icon: "sprout", title: "How to list produce", text: "Add your crop, quantity, expected price, harvest date and grade. Photos help procurement match your lot quickly.", to: "produce/new", action: "Add produce" },
  { icon: "file", title: "Accepting purchase orders", text: "Review the quantity, rate and pickup time. Accept, ask for an adjustment before accepting, or decline with a reason.", to: "orders", action: "Open orders" },
  { icon: "scale", title: "Hub quality check & grading", text: "The hub weighs every lot and records accepted, rejected and held quantities with a reason. You are paid for accepted produce.", to: "orders", action: "See QC results" },
  { icon: "bank", title: "Bank payouts", text: "Finance turns accepted produce into a settlement, approves it and records the bank transfer reference on your receipt.", to: "payments", action: "Open payments" },
];
const faqs = [
  ["What happens if my produce is graded lower than I listed?", "The hub records accepted and rejected quantities with a reason. If you disagree, raise a QC dispute from the order's QC results within a day so the team can still check the lot."],
  ["Can I change quantity or price after a purchase order arrives?", "Yes, before you accept it. Use Request adjustment on the order. Procurement approves or declines your proposal, and an approved adjustment counts as your acceptance."],
  ["Why is my new bank account not receiving payouts?", "New accounts and UPI changes are verified by finance first. Payouts go to your verified primary account."],
  ["Who can see my produce listings?", "Only Farm2Apartment operations. Listings are never published on the resident shop."],
  ["How do I add another farm?", "Go to Account → Add another farm. Add its location, crops and at least one photo."],
];

export function HelpCenter() {
  return (
    <Page title="Farmer help center" eyebrow="Support & training" lede="Step-by-step guides for your daily harvest operations." back={{ to: "account", label: "Account" }} wide>
      <Card tone="brand" label="Need help now" className="fm-help-hero">
        <h2>Need help with a harvest or payment?</h2>
        <p>Message our team. Tell us your preferred language and we will reply or call you in it.</p>
        <Link className="fm-button fm-button--light" to="account/support"><Icon name="chat" size={18} />Message support</Link>
      </Card>
      <div className="fm-card-grid">
        {guides.map((guide) => (
          <Card key={guide.title} label={guide.title}>
            <span className="fm-kpi-icon fm-kpi-icon--brand"><Icon name={guide.icon} /></span>
            <h3>{guide.title}</h3>
            <p className="fm-muted">{guide.text}</p>
            <Link className="fm-link" to={guide.to}>{guide.action} <Icon name="forward" size={16} /></Link>
          </Card>
        ))}
      </div>
      <Card label="Common questions">
        <h2>Common farmer questions</h2>
        <div className="fm-faq">
          {faqs.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}
        </div>
      </Card>
    </Page>
  );
}
