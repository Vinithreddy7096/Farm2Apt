import { useEffect, useState, type FormEvent } from "react";
import { csrfToken, getIdentity, type Identity } from "../api/session";
import { workspacePath } from "../workspace/routes";
import { howItWorksPath } from "./HowItWorksPage";
import { Icon } from "./icons";
import SiteFooter from "./SiteFooter";
import SiteHeader from "./SiteHeader";
import { examplePin, pilotCity, pilotLocation } from "./location";
import "./landing.css";
import "./howItWorks.css";
import "./home.css";
import "./register.css";
import "./join.css";

export const joinCommunityPath = "/join-community";

interface DirectoryApartment {
  id: number;
  name: string;
  locality: string;
  city: string;
  pin_code: string;
  towers: string[];
  active_families: number;
  next_window: { starts_at: string; ends_at: string } | null;
}

interface JoinRequest {
  id: number;
  apartment_id: number;
  apartment_name: string;
  tower: string;
  flat_number: string;
  resident_name: string;
  status: "pending" | "approved" | "declined";
  note: string;
}

type Field = "tower" | "flat_number" | "resident_name" | "mobile_number";



const istTime = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const istDay = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const statusText: Record<JoinRequest["status"], string> = {
  pending: "Waiting for Apartment Operations", approved: "Approved", declined: "Declined",
};

function place(apartment: DirectoryApartment) {
  return [apartment.locality, apartment.city].filter(Boolean).join(", ") + (apartment.pin_code ? ` • PIN ${apartment.pin_code}` : "");
}

function slot(apartment: DirectoryApartment) {
  const window = apartment.next_window;
  if (!window) return "Not scheduled yet";
  return `${istDay.format(new Date(window.starts_at))}, ${istTime.format(new Date(window.starts_at))} – ${istTime.format(new Date(window.ends_at))}`;
}

function useDirectory(query: string) {
  const [apartments, setApartments] = useState<DirectoryApartment[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch("/api/v1/communities/directory/?" + new URLSearchParams({ q: query.trim() }), { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error();
          setApartments((await response.json() as { apartments: DirectoryApartment[] }).apartments);
          setError("");
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted && !(cause instanceof DOMException)) setError("We could not load apartments. Try again.");
        });
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [query]);
  return { apartments, error };
}

/** A hub chosen on the availability checker, kept across the sign-in round trip. */
function chosenHub() {
  const params = new URLSearchParams(window.location.search);
  if (params.has("hub")) {
    const choice = { q: params.get("q") ?? "", hub: Number(params.get("hub")) };
    sessionStorage.setItem("farm2apt-join-hub", JSON.stringify(choice));
    return choice;
  }
  try {
    const saved = JSON.parse(sessionStorage.getItem("farm2apt-join-hub") ?? "null") as { q: string; hub: number } | null;
    return saved && typeof saved.q === "string" && Number.isInteger(saved.hub) ? saved : null;
  } catch {
    return null;
  }
}

export default function JoinCommunityPage() {
  const [preferred] = useState(chosenHub);
  const [identity, setIdentity] = useState<Identity | null>();
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [query, setQuery] = useState(preferred?.q ?? pilotCity);
  const { apartments, error: directoryError } = useDirectory(query);
  const [selected, setSelected] = useState<DirectoryApartment>();
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<JoinRequest>();

  useEffect(() => {
    getIdentity().then(async (user) => {
      setIdentity(user);
      if (!user) return;
      const response = await fetch("/api/v1/communities/join-requests/", { cache: "no-store" });
      if (response.ok) setRequests((await response.json() as { requests: JoinRequest[] }).requests);
    }).catch(() => setIdentity(null));
  }, []);

  // Keep the first match selected so the summary card always shows a community.
  useEffect(() => {
    if (apartments?.length && !apartments.some((item) => item.id === selected?.id)) {
      setSelected(apartments.find((item) => item.id === preferred?.hub) ?? apartments[0]);
    }
  }, [apartments, selected?.id, preferred?.hub]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries((["tower", "flat_number", "resident_name", "mobile_number"] as const)
      .map((name) => [name, String(data.get(name) ?? "").trim()])) as Record<Field, string>;
    const found: Partial<Record<Field, string>> = {};
    if (!values.tower) found.tower = "Choose your tower or block.";
    if (!values.flat_number) found.flat_number = "Enter your flat number.";
    if (!values.resident_name) found.resident_name = "Enter your full name.";
    if (!/^[6-9][0-9]{9}$/.test(values.mobile_number.replace(/\s/g, ""))) found.mobile_number = "Enter a 10-digit Indian mobile number.";
    setErrors(found);
    setFailure("");
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const response = await fetch("/api/v1/communities/join-requests/", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRFToken": await csrfToken() },
        body: JSON.stringify({ apartment_id: selected.id, ...values, mobile_number: values.mobile_number.replace(/\s/g, "") }),
      });
      const body = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (response.ok) {
        const request = body as unknown as JoinRequest;
        setSent(request);
        setRequests((current) => [request, ...current.filter((item) => item.id !== request.id)]);
      } else if (response.status === 400) {
        setErrors(Object.fromEntries(Object.entries(body).map(([key, value]) => [key, Array.isArray(value) ? String(value[0]) : String(value)])));
        setFailure("Check the highlighted fields.");
      } else if (response.status === 403) {
        setIdentity(null);
        setFailure("Sign in again to send your request.");
      } else {
        setFailure(typeof body.detail === "string" ? body.detail : "We could not send your request. Try again.");
      }
    } catch {
      setFailure("We could not reach Farm2Apartment. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const fieldProps = (name: Field) => ({
    name, id: "join-" + name, "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? "join-" + name + "-error" : undefined,
  });
  const fieldError = (name: Field) => errors[name] && <span className="register-error" id={"join-" + name + "-error"}>{errors[name]}</span>;
  const signInHref = joinCommunityPath + "?sign-in";

  return (
    <div className="landing hiw home register join">
      <a className="landing-skip" href="#join-content">Skip to content</a>
      <SiteHeader />
      <main id="join-content" tabIndex={-1} className="join-main">
        <div className="join-head">
          <p className="register-badge"><Icon name="apartment" size={16} />For Apartments • Family Enrollment</p>
          <h1>Join Your Community</h1>
          <p className="hiw-lede">
            Connect your flat to your apartment’s verified Farm2Apartment hub. Enjoy an independent family shopping cart,
            personal order history, and morning farm-to-gate deliveries.
          </p>
        </div>

        <div className="join-grid">
          <section className="hiw-panel join-form-card" aria-label="Join request">
            {identity === null && (
              <div className="join-signin" role="note">
                <p><strong>Sign in to send your request.</strong> Your request is linked to your account, and Apartment Operations approves it before you can order.</p>
                <a className="hiw-button hiw-button--small" href={signInHref}>Sign in or create account</a>
              </div>
            )}
            {requests.length > 0 && (
              <ul className="join-requests" aria-label="Your join requests">
                {requests.map((request) => (
                  <li key={request.id} className={`join-request join-request--${request.status}`}>
                    <strong>{request.apartment_name}</strong> · {request.tower}, {request.flat_number}
                    <span>{statusText[request.status]}</span>
                    {request.status === "approved" && <a href={workspacePath("resident")}>Open your resident workspace</a>}
                  </li>
                ))}
              </ul>
            )}
            <form onSubmit={(event) => void submit(event)} noValidate>
              <fieldset disabled={busy || !!sent}>
                <div className="join-step">
                  <div className="join-step-head">
                    <h2><span className="join-step-number">1</span>Find Your Registered Apartment</h2>
                    <span className="join-chip">{pilotLocation}</span>
                  </div>
                  <label className="join-search">
                    <span className="sr-only">Search apartments</span>
                    <Icon name="search" size={20} />
                    <input type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)}
                      placeholder={`Search by apartment name or PIN code (e.g., ${examplePin})`} />
                  </label>
                  {directoryError && <p className="register-error" role="alert">{directoryError}</p>}
                  {apartments?.length === 0 && (
                    <p className="home-muted">No participating apartment matches. <a href="/register-apartment">Register your apartment</a> instead.</p>
                  )}
                  <div className="join-results" role="radiogroup" aria-label="Apartments">
                    {apartments?.map((apartment) => {
                      const chosen = apartment.id === selected?.id;
                      return (
                        <button key={apartment.id} type="button" role="radio" aria-checked={chosen}
                          className={"join-result" + (chosen ? " is-selected" : "")} onClick={() => setSelected(apartment)}>
                          <span>
                            <span className="join-result-name">
                              {apartment.name}
                              <span className="join-hub"><Icon name="checkCircle" size={12} />Active Hub</span>
                            </span>
                            <span className="home-muted">{place(apartment)}</span>
                          </span>
                          <span className="join-radio" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="join-step">
                  <h2><span className="join-step-number">2</span>Select Tower / Block &amp; Flat Number</h2>
                  <div className="register-pair">
                    <div className="register-field">
                      <label htmlFor="join-tower">Tower / Block</label>
                      {selected?.towers.length ? (
                        <select {...fieldProps("tower")} key={selected.id} defaultValue={selected.towers[0]}>
                          {selected.towers.map((tower) => <option key={tower}>{tower}</option>)}
                        </select>
                      ) : <input {...fieldProps("tower")} key={selected?.id ?? 0} maxLength={60} placeholder="e.g., Block C" />}
                      {fieldError("tower")}
                    </div>
                    <div className="register-field">
                      <label htmlFor="join-flat_number">Flat Number</label>
                      <input {...fieldProps("flat_number")} maxLength={20} placeholder="e.g., A-1204" />
                      {fieldError("flat_number")}
                    </div>
                  </div>
                </div>

                <div className="join-step">
                  <h2><span className="join-step-number">3</span>Family Details &amp; Mobile Number</h2>
                  <div className="register-field">
                    <label htmlFor="join-resident_name">Resident Full Name</label>
                    <input {...fieldProps("resident_name")} maxLength={120} autoComplete="name" placeholder="Enter your full name" />
                    {fieldError("resident_name")}
                  </div>
                  <div className="register-field">
                    <label htmlFor="join-mobile_number">Mobile Number (+91)</label>
                    <span className="register-phone">
                      <span aria-hidden="true">+91</span>
                      <input {...fieldProps("mobile_number")} type="tel" inputMode="numeric" maxLength={11} autoComplete="tel-national" placeholder="98765 43210" />
                    </span>
                    {fieldError("mobile_number")}
                  </div>
                </div>

                {failure && <p className="register-failure" role="alert">{failure}</p>}
                {sent ? (
                  <div className="join-success" role="status">
                    <Icon name="checkCircle" size={24} />
                    <div>
                      <p><strong>Request sent, {sent.resident_name}!</strong></p>
                      <p>
                        Your flat ({sent.tower}, {sent.flat_number}) is waiting for approval under {sent.apartment_name}.
                        Apartment Operations will confirm it, then your independent shopping cart and order history open in the resident workspace.
                      </p>
                    </div>
                  </div>
                ) : identity === null ? (
                  <a className="register-submit join-submit-link" href={signInHref}>Sign in to Request to Join <Icon name="arrow" size={20} /></a>
                ) : (
                  <button type="submit" className="register-submit" disabled={!selected || identity === undefined}>
                    {busy ? "Sending…" : "Request to Join Community"} <Icon name="arrow" size={20} />
                  </button>
                )}
              </fieldset>
            </form>
          </section>

          <aside className="join-aside">
            <section className="hiw-panel join-summary" aria-label="Selected community hub">
              <div className="join-summary-top">
                <span className="join-chip">Selected Community Hub</span>
                <Icon name="truck" size={22} />
              </div>
              <h2>{selected?.name ?? "Choose an apartment"}</h2>
              <p className="home-muted">{selected ? place(selected) : "Search for your apartment to see its hub details."}</p>
              <dl>
                <div><dt>Active Families</dt><dd className="join-strong">{selected ? selected.active_families : "–"}</dd></div>
                <div><dt>Next Drop Slot</dt><dd>{selected ? slot(selected) : "–"}</dd></div>
              </dl>
            </section>
            <section className="hiw-panel join-account" aria-labelledby="join-account-title">
              <h2 id="join-account-title">Your Independent Family Account</h2>
              <div>
                <div><Icon name="cart" size={22} /><h3>Private Cart</h3><p className="home-muted">Order fresh produce tailored to your family’s weekly needs.</p></div>
                <div><Icon name="receipt" size={22} /><h3>Order History</h3><p className="home-muted">Track past deliveries, invoices, and crate returns anytime.</p></div>
              </div>
            </section>
            <figure className="hiw-panel join-photo">
              <img src="/landing/join-basket.jpg" width="1200" height="655" loading="lazy"
                alt="A woven basket of fresh vegetables on a sunlit apartment kitchen counter" />
              <figcaption>
                <span><Icon name="leaf" size={18} />Harvested within 18 hours of delivery</span>
                <p className="home-muted">Every crate is tagged with farm origin, harvest timestamp, and delivered directly to your tower’s designated drop-off point.</p>
              </figcaption>
            </figure>
          </aside>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
