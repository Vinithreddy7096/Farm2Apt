import { useEffect, useRef, useState, type FormEvent } from "react";
import { csrfToken } from "../api/session";
import { joinCommunityPath } from "./JoinCommunityPage";
import { Icon } from "./icons";
import SiteFooter from "./SiteFooter";
import SiteHeader from "./SiteHeader";
import "./landing.css";
import "./howItWorks.css";
import "./home.css";
import "./register.css";
import "./availability.css";

export const availabilityPath = "/check-availability";

interface ActiveHub {
  id: number;
  name: string;
  locality: string;
  city: string;
  pin_code: string;
  active_families: number;
  next_window: { starts_at: string; ends_at: string } | null;
  delivery_days: string[];
}

interface LaunchingHub {
  id: number;
  name: string;
  locality: string;
  city: string;
  pin_code: string;
  waitlist_count: number;
  waitlist_target: number;
}

type Filter = "all" | "active" | "upcoming";
type RequestField = "society_name" | "pin_code" | "city" | "flats_band" | "contact_name" | "contact";

const cities = ["Bengaluru", "Hyderabad", "Pune", "Mumbai", "Chennai"];
const dayLabel: Record<string, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
const flatBands = [
  { value: "50-150", label: "50 – 150 Flats" }, { value: "150-300", label: "150 – 300 Flats" },
  { value: "300-600", label: "300 – 600 Flats" }, { value: "600+", label: "600+ Flats" },
];
const slotTime = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const contactPattern = /^(\+?91[\s-]?)?[6-9]\d{4}\s?\d{5}$|^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function initialQuery() {
  return new URLSearchParams(window.location.search).get("q")?.trim().slice(0, 80) || "Bengaluru";
}

function deliveryDays(days: string[]) {
  if (days.length === 7) return "Daily Morning";
  return days.length ? days.map((day) => dayLabel[day] ?? day).join(", ") : "Being scheduled";
}

function place(hub: { locality: string; city: string }) {
  return [hub.locality, hub.city].filter(Boolean).join(", ") || "Location shared on joining";
}

function useAvailability(query: string) {
  const [result, setResult] = useState<{ active: ActiveHub[]; upcoming: LaunchingHub[] }>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    fetch("/api/v1/communities/availability/?" + new URLSearchParams({ q: query }), { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        setResult(await response.json() as { active: ActiveHub[]; upcoming: LaunchingHub[] });
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("We could not check availability right now.");
      });
    return () => controller.abort();
  }, [query, attempt]);
  return { result, error, retry: () => setAttempt((value) => value + 1), setResult };
}

function NotifyButton({ hub, onJoined }: { hub: LaunchingHub; onJoined: (count: number) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const field = `notify-${hub.id}`;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const contact = String(new FormData(event.currentTarget).get("contact") ?? "").trim();
    if (!contactPattern.test(contact)) {
      setError("Enter a 10-digit mobile number or an email address.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/communities/${hub.id}/launch-waitlist/`, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRFToken": await csrfToken() },
        body: JSON.stringify({ contact }),
      });
      const body = await response.json().catch(() => ({})) as { waitlist_count?: number; contact?: string[]; detail?: string };
      if (response.ok) {
        setDone(true);
        if (typeof body.waitlist_count === "number") onJoined(body.waitlist_count);
      } else if (response.status === 429) {
        setError("Too many requests from this connection. Try again later.");
      } else {
        setError(body.contact?.[0] ?? body.detail ?? "We could not add you. Try again.");
      }
    } catch {
      setError("We could not reach Farm2Apartment. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (done) return <p className="avail-notify-done" role="status"><Icon name="checkCircle" size={18} />Added to Launch Waitlist</p>;
  if (!open) {
    return <button type="button" className="avail-outline" onClick={() => setOpen(true)}>Notify Me on Launch</button>;
  }
  return (
    <form className="avail-notify" onSubmit={(event) => void submit(event)} noValidate>
      <label htmlFor={field}>Mobile number or email for {hub.name}</label>
      <div>
        <input id={field} name="contact" autoFocus maxLength={254} autoComplete="email" placeholder="+91 98XXX XXXXX"
          aria-invalid={Boolean(error)} aria-describedby={error ? field + "-error" : undefined} disabled={busy} />
        <button type="submit" disabled={busy}>{busy ? "Adding…" : "Notify Me"}</button>
      </div>
      {error && <span className="register-error" id={field + "-error"}>{error}</span>}
    </form>
  );
}

function ServiceRequestForm({ query }: { query: string }) {
  const [errors, setErrors] = useState<Partial<Record<RequestField, string>>>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState("");
  const requestKey = useRef<string>(undefined);
  const pin = /\b[1-9]\d{5}\b/.exec(query)?.[0] ?? "";
  const city = cities.find((name) => query.toLowerCase().includes(name.toLowerCase())) ?? "Bengaluru";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const values = Object.fromEntries((["society_name", "pin_code", "city", "flats_band", "contact_name", "contact"] as const)
      .map((name) => [name, String(data.get(name) ?? "").trim()])) as Record<RequestField, string>;
    const found: Partial<Record<RequestField, string>> = {};
    if (!values.society_name) found.society_name = "Enter your apartment or society name.";
    if (!/^[1-9]\d{5}$/.test(values.pin_code)) found.pin_code = "Enter a valid 6-digit PIN code.";
    if (!values.contact_name) found.contact_name = "Enter your name.";
    if (!contactPattern.test(values.contact)) found.contact = "Enter a 10-digit mobile number or an email address.";
    setErrors(found);
    setFailure("");
    if (Object.keys(found).length) return;
    // Retries of the same details reuse the key, so a lost response cannot file the request twice.
    requestKey.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      const response = await fetch("/api/v1/service-requests/", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRFToken": await csrfToken() },
        body: JSON.stringify({ request_key: requestKey.current, ...values }),
      });
      const body = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (response.ok) {
        setSent(values.society_name);
        requestKey.current = undefined;
        form.reset();
      } else if (response.status === 400) {
        setErrors(Object.fromEntries(Object.entries(body).map(([key, value]) => [key, Array.isArray(value) ? String(value[0]) : String(value)])));
        setFailure("Check the highlighted fields.");
      } else if (response.status === 429) {
        setFailure("Too many requests from this connection. Try again in an hour.");
      } else {
        setFailure(typeof body.detail === "string" ? body.detail : "We could not send your request. Try again.");
      }
    } catch {
      setFailure("We could not reach Farm2Apartment. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const fieldProps = (name: RequestField) => ({
    id: "avail-" + name, name, disabled: busy, "aria-invalid": Boolean(errors[name]),
    "aria-describedby": errors[name] ? `avail-${name}-error` : undefined,
    onChange: () => { requestKey.current = undefined; },
  });
  const fieldError = (name: RequestField) => errors[name] && <span className="register-error" id={`avail-${name}-error`}>{errors[name]}</span>;

  return (
    <form className="avail-request-form register-form" onSubmit={(event) => void submit(event)} noValidate aria-label="Request community onboarding">
      <div className="register-pair">
        <div className="register-field">
          <label htmlFor="avail-society_name">Apartment / Society Name</label>
          <input {...fieldProps("society_name")} maxLength={160} placeholder="e.g., Purva Fountain Square" />
          {fieldError("society_name")}
        </div>
        <div className="register-field">
          <label htmlFor="avail-pin_code">PIN Code</label>
          <input {...fieldProps("pin_code")} key={pin} defaultValue={pin} inputMode="numeric" maxLength={6} autoComplete="postal-code" placeholder="e.g., 560037" />
          {fieldError("pin_code")}
        </div>
      </div>
      <div className="register-pair">
        <div className="register-field">
          <label htmlFor="avail-city">City</label>
          <select {...fieldProps("city")} key={city} defaultValue={city}>
            {[...cities, "Delhi NCR", "Other"].map((name) => <option key={name}>{name}</option>)}
          </select>
          {fieldError("city")}
        </div>
        <div className="register-field">
          <label htmlFor="avail-flats_band">Approx. Number of Flats</label>
          <select {...fieldProps("flats_band")} defaultValue="50-150">
            {flatBands.map((band) => <option key={band.value} value={band.value}>{band.label}</option>)}
          </select>
        </div>
      </div>
      <div className="register-pair">
        <div className="register-field">
          <label htmlFor="avail-contact_name">Your Name</label>
          <input {...fieldProps("contact_name")} maxLength={120} autoComplete="name" placeholder="Resident or RWA Member" />
          {fieldError("contact_name")}
        </div>
        <div className="register-field">
          <label htmlFor="avail-contact">Phone or Email</label>
          <input {...fieldProps("contact")} maxLength={254} placeholder="+91 98XXX XXXXX" />
          {fieldError("contact")}
        </div>
      </div>
      {failure && <p className="register-failure" role="alert">{failure}</p>}
      <div className="avail-request-actions">
        {sent && <p role="status">Request received for {sent}! Our onboarding team will reach out within 24 hours.</p>}
        <button type="submit" disabled={busy}>{busy ? "Sending…" : "Request Community Onboarding"}</button>
      </div>
    </form>
  );
}

export default function AvailabilityPage() {
  const [query, setQuery] = useState(initialQuery);
  const [draft, setDraft] = useState(query);
  const [filter, setFilter] = useState<Filter>("all");
  const { result, error, retry, setResult } = useAvailability(query);

  function search(value: string) {
    const next = value.trim().slice(0, 80);
    if (!next) return;
    setDraft(next);
    setQuery(next);
    setFilter("all");
    window.history.replaceState(null, "", `${availabilityPath}?${new URLSearchParams({ q: next })}`);
  }

  const active = result?.active ?? [];
  const upcoming = result?.upcoming ?? [];
  const pin = /\b[1-9]\d{5}\b/.exec(query)?.[0];
  const hubCity = cities.find((name) => query.toLowerCase().includes(name.toLowerCase())) ?? active[0]?.city ?? upcoming[0]?.city ?? "";
  const status = !result ? "Checking…" : active.length ? "Serviceable" : upcoming.length ? "Launching Soon" : "Not Yet Live";
  const tabs: Array<{ id: Filter; label: string; count: number }> = [
    { id: "all", label: "All", count: active.length + upcoming.length },
    { id: "active", label: "Active Now", count: active.length },
    { id: "upcoming", label: "Upcoming", count: upcoming.length },
  ];

  function joined(id: number, count: number) {
    setResult((current) => current && {
      ...current, upcoming: current.upcoming.map((hub) => hub.id === id ? { ...hub, waitlist_count: count } : hub),
    });
  }

  return (
    <div className="landing hiw home register avail">
      <a className="landing-skip" href="#availability-content">Skip to content</a>
      <SiteHeader />
      <main id="availability-content" tabIndex={-1} className="avail-main">
        <section className="avail-hero" aria-labelledby="avail-title">
          <div className="avail-intro">
            <p className="avail-live"><span aria-hidden="true" />Live in 140+ Apartment Communities</p>
            <h1 id="avail-title">Check Farm2Apartment Service Availability</h1>
            <p className="hiw-lede">
              Enter your PIN code or city to see if morning 6:00 AM farm-to-gate deliveries are active in your apartment
              community, or request onboarding for your society.
            </p>
            <form className="avail-search" role="search" onSubmit={(event) => { event.preventDefault(); search(draft); }}>
              <label className="avail-search-field">
                <Icon name="pin" size={20} />
                <span className="sr-only">PIN code or city</span>
                <input type="search" value={draft} maxLength={80} onChange={(event) => setDraft(event.currentTarget.value)}
                  placeholder="Enter PIN code or city (e.g., 560001, Bengaluru)" />
              </label>
              <button type="submit"><Icon name="search" size={18} />Check Availability</button>
            </form>
            <div className="avail-cities" role="group" aria-label="Popular cities">
              <span>Popular cities:</span>
              {cities.map((name) => (
                <button key={name} type="button" aria-pressed={query.toLowerCase() === name.toLowerCase()} onClick={() => search(name)}>{name}</button>
              ))}
            </div>
          </div>

          <aside className="hiw-panel avail-map" aria-label="Delivery hub coverage">
            <div className="avail-map-head">
              <h2><Icon name="pin" size={20} />{hubCity ? `${hubCity} Delivery Hub` : "Delivery Hub"}</h2>
              <span>{active.length} Active {active.length === 1 ? "Zone" : "Zones"}</span>
            </div>
            <div className="avail-map-frame">
              <img src="/landing/availability-map.jpg" width="800" height="514" alt="Stylized map of delivery hubs across the city" />
              <div className="avail-map-area">
                <div>
                  <p>Selected Area</p>
                  <p className="avail-map-place">{query.replace(",", " •")}</p>
                </div>
                <span className={`avail-status avail-status--${active.length ? "live" : "soon"}`}>
                  {active.length > 0 && <Icon name="checkCircle" size={14} />}{status}
                </span>
              </div>
            </div>
          </aside>
        </section>

        <section className="avail-results" aria-labelledby="avail-results-title">
          <div className="avail-results-head">
            <div>
              <h2 id="avail-results-title">Communities Near <span>{query}</span></h2>
              <p className="home-muted">Select your apartment to view delivery slots or join an upcoming zone waitlist.</p>
            </div>
            <div className="avail-tabs" role="group" aria-label="Filter communities">
              {tabs.map((tab) => (
                <button key={tab.id} type="button" aria-pressed={filter === tab.id} onClick={() => setFilter(tab.id)}>
                  {tab.label} ({tab.count})
                </button>
              ))}
            </div>
          </div>

          {error && <p className="register-failure" role="alert">{error} <button type="button" className="avail-link" onClick={retry}>Try again</button></p>}
          {!result && !error && <p className="home-muted" role="status">Checking communities…</p>}
          {result && active.length + upcoming.length === 0 && (
            <p className="avail-empty">
              No Farm2Apartment communities {pin ? `near PIN ${pin}` : `match “${query}”`} yet.{" "}
              <a href="#request-service">Request service for your apartment</a> and we will plan a launch.
            </p>
          )}

          <ul className="avail-grid" aria-label="Communities">
            {filter !== "upcoming" && active.map((hub) => (
              <li key={"a" + hub.id} className="avail-card" aria-label={hub.name}>
                <div className="avail-card-top">
                  <span className="avail-badge avail-badge--live">
                    <span aria-hidden="true" />Active • {hub.next_window ? `${slotTime.format(new Date(hub.next_window.starts_at))} Slot` : "Slots Opening Soon"}
                  </span>
                  <span className="avail-pin">{hub.pin_code}</span>
                </div>
                <h3>{hub.name}</h3>
                <p className="home-muted">{place(hub)}</p>
                <dl>
                  <div><dt>Delivery Days</dt><dd>{deliveryDays(hub.delivery_days)}</dd></div>
                  <div><dt>Active Households</dt><dd>{hub.active_families} {hub.active_families === 1 ? "Flat" : "Flats"}</dd></div>
                </dl>
                <a className="avail-join" href={`${joinCommunityPath}?${new URLSearchParams({ q: hub.pin_code || hub.name, hub: String(hub.id) })}`}>
                  Join Community<span className="sr-only">: {hub.name}</span>
                </a>
              </li>
            ))}
            {filter !== "active" && upcoming.map((hub) => {
              const progress = Math.min(100, Math.round(hub.waitlist_count / hub.waitlist_target * 100));
              return (
                <li key={"u" + hub.id} className="avail-card avail-card--soon" aria-label={hub.name}>
                  <div className="avail-card-top">
                    <span className="avail-badge avail-badge--soon"><Icon name="clock" size={14} />Launching Soon</span>
                    <span className="avail-pin">{hub.pin_code}</span>
                  </div>
                  <h3>{hub.name}</h3>
                  <p className="home-muted">{place(hub)}</p>
                  <div className="avail-progress">
                    <div><span>Waitlist Progress</span><strong>{hub.waitlist_count} / {hub.waitlist_target} Residents</strong></div>
                    <div role="progressbar" aria-label={`${hub.name} waitlist`} aria-valuemin={0} aria-valuemax={hub.waitlist_target}
                      aria-valuenow={Math.min(hub.waitlist_count, hub.waitlist_target)}>
                      <span style={{ width: `${progress}%` }} />
                    </div>
                  </div>
                  <NotifyButton hub={hub} onJoined={(count) => joined(hub.id, count)} />
                </li>
              );
            })}
          </ul>
        </section>

        <section className="hiw-panel avail-request" id="request-service" aria-labelledby="avail-request-title">
          <div className="avail-request-intro">
            <p className="avail-tag"><Icon name="apartment" size={14} />Unlisted Community?</p>
            <h2 id="avail-request-title">Request Service for Your Apartment</h2>
            <p className="home-muted">
              Don’t see your apartment society listed? Share your community details and our onboarding team will coordinate
              with your RWA or Association to set up a dedicated 6:00 AM farm-fresh drop point.
            </p>
            <ul>
              <li><Icon name="checkCircle" size={18} />Zero setup cost for apartment associations</li>
              <li><Icon name="checkCircle" size={18} />Dedicated cold-chain crate drop at your main gate</li>
              <li><Icon name="checkCircle" size={18} />Priority launch when 25+ residents sign up</li>
            </ul>
          </div>
          <ServiceRequestForm query={query} />
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
