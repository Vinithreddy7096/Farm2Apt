import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { csrfToken, getIdentity, type Identity } from "../api/session";
import { workspacePath } from "../workspace/routes";
import { Icon } from "./icons";
import { examplePin, pilotCity, pilotLocation } from "./location";
import SiteFooter from "./SiteFooter";
import SiteHeader from "./SiteHeader";
import { publicRoutes } from "./siteLinks";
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
  apartment_name: string;
  tower: string;
  floor?: string;
  flat_number: string;
  resident_name: string;
  status: "pending" | "approved" | "declined";
}

interface ApartmentChoice {
  q: string;
  hub: number;
  details?: boolean;
}

const fields = ["tower", "flat_number", "resident_name", "mobile_number"] as const;
type Field = (typeof fields)[number];

const choiceKey = "farm2apt-join-hub";
const requestPath = "/api/v1/communities/join-requests/";
const signInHref = joinCommunityPath + "?sign-in";
const steps = ["Find your apartment", "Flat details", "Membership status"];
const statusText: Record<JoinRequest["status"], string> = {
  pending: "Waiting for Apartment Operations",
  approved: "Membership approved",
  declined: "Request declined",
};
const istTime = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const istDay = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

function place(apartment: DirectoryApartment) {
  const city = apartment.city.toLowerCase() === apartment.locality.toLowerCase() ? "" : apartment.city;
  return [[apartment.locality, city].filter(Boolean).join(", "),
    apartment.pin_code && "PIN " + apartment.pin_code].filter(Boolean).join(" • ");
}

function slot(apartment: DirectoryApartment) {
  const window = apartment.next_window;
  if (!window) return "Not scheduled yet";
  const starts = new Date(window.starts_at);
  return istDay.format(starts) + ", " + istTime.format(starts) + " – " + istTime.format(new Date(window.ends_at));
}

function useDirectory(query: string) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; apartments?: DirectoryApartment[]; failed?: boolean }>();
  const key = attempt + ":" + query;
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/v1/communities/directory/?" + new URLSearchParams({ q: query }), {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const { apartments } = await response.json() as { apartments: DirectoryApartment[] };
        if (!controller.signal.aborted) setResult({ key, apartments });
      } catch {
        if (!controller.signal.aborted) setResult({ key, failed: true });
      }
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [key, query]);
  return { result: result?.key === key ? result : undefined, retry: () => setAttempt((current) => current + 1) };
}

function chosenHub(): ApartmentChoice | null {
  const params = new URLSearchParams(window.location.search);
  const hub = Number(params.get("hub"));
  if (Number.isSafeInteger(hub) && hub > 0) return { q: params.get("q") ?? "", hub };
  try {
    const saved = JSON.parse(sessionStorage.getItem(choiceKey) ?? "null") as ApartmentChoice | null;
    return saved && typeof saved.q === "string" && Number.isSafeInteger(saved.hub) && saved.hub > 0 ? saved : null;
  } catch {
    return null;
  }
}

/** The invitation code from a lobby QR poster link, if any. */
function codeFromLink() {
  return new URLSearchParams(window.location.search).get("code")?.trim() ?? "";
}

export default function JoinCommunityPage() {
  const [preferred] = useState(chosenHub);
  const [codeApartment, setCodeApartment] = useState<DirectoryApartment>();
  const [code, setCode] = useState(codeFromLink);
  const [codeError, setCodeError] = useState("");
  const [codeBusy, setCodeBusy] = useState(false);
  const [identity, setIdentity] = useState<Identity | null>();
  const [requests, setRequests] = useState<JoinRequest[]>([]);
  const [query, setQuery] = useState(preferred?.q ?? pilotCity);
  const { result, retry: retryDirectory } = useDirectory(query.trim());
  const apartments = result?.apartments;
  const [selectedId, setSelectedId] = useState(preferred?.hub);
  const selected = apartments?.find(({ id }) => id === selectedId)
    ?? (codeApartment?.id === selectedId ? codeApartment : undefined);
  const [enteringDetails, setEnteringDetails] = useState(Boolean(preferred?.details));
  const [submitted, setSubmitted] = useState<JoinRequest>();
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [statusError, setStatusError] = useState("");
  const step = submitted ? 2 : enteringDetails && selected ? 1 : 0;
  const heading = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef(Boolean(preferred?.details));

  const refreshStatus = useCallback(async () => {
    setChecking(true);
    setStatusError("");
    try {
      const user = await getIdentity();
      setIdentity(user);
      if (!user) {
        setRequests([]);
        setSubmitted(undefined);
        return;
      }
      const response = await fetch(requestPath, { cache: "no-store" });
      if (!response.ok) throw new Error();
      setRequests((await response.json() as { requests: JoinRequest[] }).requests);
    } catch {
      setStatusError("We could not check your request status. Please try again.");
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    try {
      sessionStorage.removeItem(choiceKey);
    } catch {
      // The public search also works without session storage.
    }
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (focusNext.current && heading.current && (!enteringDetails || step > 0 || result)) {
      heading.current.focus();
      focusNext.current = false;
    }
  }, [enteringDetails, result, step]);

  const applyCode = useCallback(async (raw: string) => {
    const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (cleaned.length !== 8) {
      setCodeError("Enter the 8-character code from your RWA or lobby poster.");
      return;
    }
    setCodeBusy(true);
    setCodeError("");
    try {
      const response = await fetch("/api/v1/communities/join-code/?" + new URLSearchParams({ code: cleaned }), { cache: "no-store" });
      const body = await response.json().catch(() => ({})) as { apartment?: DirectoryApartment; detail?: string; code?: string[] };
      if (response.ok && body.apartment) {
        setCodeApartment(body.apartment);
        setQuery(body.apartment.name);
        setSelectedId(body.apartment.id);
        setEnteringDetails(true);
        focusNext.current = true;
      } else if (response.status === 429) {
        setCodeError("Too many code attempts. Try again in a little while.");
      } else {
        setCodeError(body.code?.[0] ?? body.detail ?? "That code doesn't match a participating apartment.");
      }
    } catch {
      setCodeError("We could not check that code. Check your connection and try again.");
    } finally {
      setCodeBusy(false);
    }
  }, []);

  useEffect(() => {
    const linked = codeFromLink();
    if (linked) void applyCode(linked);
  }, [applyCode]);

  function rememberSelection() {
    if (!selected) return;
    try {
      sessionStorage.setItem(choiceKey, JSON.stringify({ q: query, hub: selected.id, details: enteringDetails }));
    } catch {
      // Sign-in still works when browser storage is unavailable.
    }
  }

  function findApartment() {
    setEnteringDetails(false);
    setSubmitted(undefined);
    setErrors({});
    setFailure("");
    focusNext.current = true;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !identity || busy) return;
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(fields.map((name) => [name, String(data.get(name) ?? "").trim()])) as Record<Field, string>;
    values.mobile_number = values.mobile_number.replace(/\s/g, "");
    const found: Partial<Record<Field, string>> = {};
    if (!values.tower) found.tower = "Choose your tower or block.";
    if (!values.flat_number) found.flat_number = "Enter your flat number.";
    if (!values.resident_name) found.resident_name = "Enter your full name.";
    if (!/^[6-9][0-9]{9}$/.test(values.mobile_number)) found.mobile_number = "Enter a 10-digit Indian mobile number.";
    setErrors(found);
    setFailure("");
    if (Object.keys(found).length) {
      setFailure("Check the highlighted fields.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(requestPath, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRFToken": await csrfToken() },
        body: JSON.stringify({
          apartment_id: selected.id, ...values,
          floor: String(data.get("floor") ?? "").trim(), residency: String(data.get("residency") ?? ""),
        }),
      });
      const body = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (response.ok) {
        const request = body as unknown as JoinRequest;
        setRequests((current) => [request, ...current.filter((item) => item.id !== request.id)]);
        focusNext.current = true;
        setSubmitted(request);
      } else if (response.status === 400) {
        setErrors(Object.fromEntries(Object.entries(body).map(([key, value]) => [key, Array.isArray(value) ? String(value[0]) : String(value)])));
        setFailure(typeof body.detail === "string" ? body.detail : "Check the highlighted fields.");
      } else if (response.status === 403) {
        setIdentity(null);
        setRequests([]);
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
  const canOpenWorkspace = identity?.roles.includes("resident");
  const statusHeading = requests.find((item) => item.id === submitted?.id)?.status;

  return (
    <div className="landing hiw home register join">
      <a className="landing-skip" href="#join-content">Skip to content</a>
      <SiteHeader />
      <main id="join-content" tabIndex={-1} className="join-main">
        <header className="join-head">
          <span className="join-chip"><Icon name="pin" size={14} />{pilotLocation}</span>
          <h1>Join Your Community</h1>
          <p className="hiw-lede">Find your apartment and ask Apartment Operations to verify your flat.</p>
        </header>

        <ol className="join-progress" aria-label="Community onboarding">
          {steps.map((label, index) => (
            <li key={label} aria-current={step === index ? "step" : undefined} className={index <= step ? "is-reached" : undefined}>
              <span aria-hidden="true">{index < step ? <Icon name="check" size={14} /> : index + 1}</span>{label}
            </li>
          ))}
        </ol>

        <div className="join-grid">
          <div className="join-primary">
            {identity && requests.length > 0 && (
              <section className="hiw-panel join-status" aria-labelledby="join-status-title">
                <div className="join-step-head">
                  <h2 id="join-status-title" ref={step === 2 ? heading : undefined} tabIndex={-1}>Membership status</h2>
                  <button className="secondary join-control" type="button"
                    disabled={checking} onClick={() => void refreshStatus()}>{checking ? "Checking…" : "Check status"}</button>
                </div>
                {submitted && statusHeading === "pending" && (
                  <p className="join-confirmation" role="status">Request sent, {submitted.resident_name}!</p>
                )}
                <ul className="join-requests" aria-label="Your join requests" aria-live="polite">
                  {requests.map((request) => (
                    <li key={request.id} className={"join-request join-request--" + request.status}>
                      <div className="join-request-title">
                        <strong>{request.apartment_name}</strong>
                        <span className="join-request-state"><Icon name={request.status === "approved" ? "checkCircle" : request.status === "pending" ? "clock" : "shield"} size={16} />
                          {statusText[request.status]}</span>
                      </div>
                      <p className="home-muted">{request.tower}{request.floor ? ` · Floor ${request.floor}` : ""} · Flat {request.flat_number}</p>
                      {request.status === "pending" && <p>Apartment Operations will review your flat details.</p>}
                      {request.status === "approved" && canOpenWorkspace && (
                        <a className="hiw-button hiw-button--small" href={workspacePath("resident")}>Open your resident workspace <Icon name="arrow" size={16} /></a>
                      )}
                      {request.status === "declined" && <p>Review your flat details and send a new request, or <a href={publicRoutes.contact}>contact support</a>.</p>}
                    </li>
                  ))}
                </ul>
                {step === 2 && <button className="secondary join-control" type="button" onClick={findApartment}>Find another apartment</button>}
              </section>
            )}

            {statusError && (
              <div className="join-alert">
                <p role="alert">{statusError}</p>
                <button type="button" className="secondary join-control"
                  disabled={checking} onClick={() => void refreshStatus()}>Retry status check</button>
              </div>
            )}

            {step === 0 && (
              <section className="hiw-panel join-form-card" aria-labelledby="join-search-title">
                <div className="join-step">
                  <div className="join-step-head">
                    <h2 id="join-search-title" ref={heading} tabIndex={-1}>Find your apartment</h2>
                    {identity === null && <a className="join-text-link" href={signInHref} onClick={rememberSelection}>Sign in to check a request</a>}
                    {canOpenWorkspace && requests.length === 0 && (
                      <a className="join-text-link" href={workspacePath("resident")}>Open your resident workspace</a>
                    )}
                  </div>
                  <label className="join-search">
                    <span className="sr-only">Search apartments</span>
                    <Icon name="search" size={20} />
                    <input type="search" value={query} onChange={(event) => {
                      setQuery(event.currentTarget.value);
                      setSelectedId(undefined);
                      setEnteringDetails(false);
                    }} placeholder={"Search by name, locality, or PIN (e.g. " + examplePin + ")"} />
                  </label>
                  {!result && <p className="home-muted" role="status">Searching apartments…</p>}
                  {result?.failed && (
                    <div className="join-alert">
                      <p role="alert">We could not load apartments. Try again.</p>
                      <button type="button" className="secondary join-control" onClick={retryDirectory}>Retry search</button>
                    </div>
                  )}
                  {apartments?.length === 0 && <p className="home-muted">No participating apartments match your search.</p>}
                  {!!apartments?.length && (
                    <fieldset className="join-results">
                      <legend className="sr-only">Apartments</legend>
                      {apartments.map((apartment) => (
                        <label key={apartment.id} className={"join-result" + (apartment.id === selectedId ? " is-selected" : "")}>
                          <span className="join-result-icon"><Icon name="apartment" size={22} /></span>
                          <span className="join-result-info">
                            <strong>{apartment.name}</strong>
                            <span className="home-muted">{place(apartment)}</span>
                          </span>
                          <input type="radio" name="apartment" value={apartment.id} checked={apartment.id === selectedId}
                            onChange={() => setSelectedId(apartment.id)} />
                        </label>
                      ))}
                    </fieldset>
                  )}
                  <button type="button" className="register-submit" disabled={!selected} onClick={() => {
                    setEnteringDetails(true);
                    focusNext.current = true;
                  }}>Continue to flat details <Icon name="arrow" size={18} /></button>
                  <form className="join-code" onSubmit={(event) => { event.preventDefault(); void applyCode(code); }} noValidate>
                    <label htmlFor="join-code">Have an invitation code?</label>
                    <p className="home-muted" id="join-code-hint">Your RWA shares an 8-character code, also printed under the QR poster in your lobby.</p>
                    <div>
                      <input id="join-code" value={code} maxLength={12} autoCapitalize="characters" autoComplete="off" spellCheck={false}
                        placeholder="e.g. HBQ7-K2MX" aria-describedby={codeError ? "join-code-error" : "join-code-hint"} aria-invalid={codeError ? true : undefined}
                        onChange={(event) => setCode(event.currentTarget.value)} disabled={codeBusy} />
                      <button type="submit" className="secondary join-control" disabled={codeBusy}>{codeBusy ? "Checking…" : "Use code"}</button>
                    </div>
                    {codeError && <span className="register-error" id="join-code-error" role="alert">{codeError}</span>}
                  </form>
                  <p className="join-register">Apartment missing? <a href="/register-apartment">Register your apartment</a></p>
                </div>
              </section>
            )}

            {step === 1 && selected && (
              <section className="hiw-panel join-form-card" aria-labelledby="join-details-title">
                <div className="join-step">
                  <button type="button" className="secondary join-control join-back"
                    disabled={busy} onClick={findApartment}>Back to apartment search</button>
                  <div>
                    <h2 id="join-details-title" ref={heading} tabIndex={-1}>Enter your flat details</h2>
                    <p className="home-muted">{selected.name} · {place(selected)}</p>
                    {codeApartment?.id === selected.id && <p className="join-code-badge"><Icon name="checkCircle" size={14} />Verified with invitation code</p>}
                  </div>
                  {failure && <p className="register-failure" role="alert">{failure}</p>}
                  {identity === undefined && !statusError && <p role="status">Checking your session…</p>}
                  {identity === null && (
                    <div className="join-signin">
                      <p>Sign in to link your flat and track your request.</p>
                      <a className="hiw-button hiw-button--small" href={signInHref} onClick={rememberSelection}>Sign in or create account</a>
                    </div>
                  )}
                  {identity && (
                    <form onSubmit={(event) => void submit(event)} noValidate>
                      <fieldset disabled={busy}>
                        <div className="register-pair">
                          <div className="register-field">
                            <label htmlFor="join-tower">Tower / Block</label>
                            {selected.towers.length ? (
                              <select {...fieldProps("tower")} defaultValue="">
                                <option value="" disabled>Choose a tower or block</option>
                                {selected.towers.map((tower) => <option key={tower}>{tower}</option>)}
                              </select>
                            ) : <input {...fieldProps("tower")} maxLength={60} placeholder="e.g. Block C" />}
                            {fieldError("tower")}
                          </div>
                          <div className="register-field">
                            <label htmlFor="join-flat_number">Flat Number</label>
                            <input {...fieldProps("flat_number")} maxLength={20} placeholder="e.g. A-1204" />
                            {fieldError("flat_number")}
                          </div>
                        </div>
                        <div className="register-pair">
                          <div className="register-field">
                            <label htmlFor="join-floor">Floor (optional)</label>
                            <input id="join-floor" name="floor" maxLength={20} inputMode="numeric" placeholder="e.g. 12" />
                          </div>
                          <fieldset className="register-field join-residency">
                            <legend>Residency (optional)</legend>
                            <div>
                              <label><input type="radio" name="residency" value="owner" /> Owner</label>
                              <label><input type="radio" name="residency" value="tenant" /> Tenant</label>
                            </div>
                          </fieldset>
                        </div>
                        <div className="register-field">
                          <label htmlFor="join-resident_name">Resident Full Name</label>
                          <input {...fieldProps("resident_name")} maxLength={120} autoComplete="name" />
                          {fieldError("resident_name")}
                        </div>
                        <div className="register-field">
                          <label htmlFor="join-mobile_number">Mobile Number (+91)</label>
                          <span className="register-phone">
                            <span aria-hidden="true">+91</span>
                            <input {...fieldProps("mobile_number")} type="tel" inputMode="numeric" maxLength={11} autoComplete="tel-national" />
                          </span>
                          {fieldError("mobile_number")}
                        </div>
                        <button type="submit" className="register-submit" disabled={busy}>
                          {busy ? "Sending…" : "Request to Join Community"} <Icon name="arrow" size={18} />
                        </button>
                      </fieldset>
                    </form>
                  )}
                </div>
              </section>
            )}
          </div>

          {selected && step !== 2 && (
            <aside className="join-aside">
              <section className="hiw-panel join-summary" aria-label="Selected community hub">
                <div className="join-summary-top"><Icon name="apartment" size={24} /></div>
                <h2>{selected.name}</h2>
                <p className="home-muted">{place(selected)}</p>
                <dl>
                  <div><dt>Active families</dt><dd>{selected.active_families}</dd></div>
                  <div><dt>Next delivery window</dt><dd>{slot(selected)}</dd></div>
                </dl>
              </section>
            </aside>
          )}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
