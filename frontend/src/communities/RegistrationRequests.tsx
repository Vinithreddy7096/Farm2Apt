import { useCallback, useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { communityError } from "./community";

type RegistrationStatus = "new" | "contacted" | "onboarded" | "declined";

interface Registration {
  id: number;
  society_name: string;
  city: string;
  pin_code: string;
  total_flats: number;
  contact_name: string;
  mobile_number: string;
  email: string;
  delivery_days: string[];
  source: "register" | "availability";
  status: RegistrationStatus;
  note: string;
  handled_at: string | null;
  created_at: string;
}

const path = "staff/apartment-registrations/";
const statusLabel: Record<RegistrationStatus, string> = {
  new: "New", contacted: "Contacted", onboarded: "Onboarded", declined: "Declined",
};
const statusTone: Record<RegistrationStatus, string> = {
  new: "pending", contacted: "submitted", onboarded: "approved", declined: "declined",
};
const dayLabel: Record<string, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
const received = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** Society sign-ups from the public Register Your Apartment page. */
export default function RegistrationRequests({ heading: Heading, onApproved }: {
  heading: "h2" | "h3";
  onApproved: () => Promise<void>;
}) {
  const [registrations, setRegistrations] = useState<Registration[]>();
  const [filter, setFilter] = useState<RegistrationStatus | "all">("new");
  const [editing, setEditing] = useState<number>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setError("");
    try {
      setRegistrations((await intakeRequest<{ registrations: Registration[] }>(path)).registrations);
    } catch (cause) {
      setError(communityError(cause));
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function update(id: number, followUp?: FormData) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = followUp
        ? await intakeRequest<Registration>(`${path}${id}/`, {
          method: "PATCH", body: { status: followUp.get("status"), note: String(followUp.get("note")).trim() },
        })
        : await intakeRequest<Registration>(`${path}${id}/approve/`, { method: "POST", body: {} });
      setRegistrations((current) => current?.map((item) => item.id === id ? updated : item));
      setEditing(undefined);
      if (!followUp) {
        setNotice(`${updated.society_name} approved for the pilot.`);
        await onApproved();
      }
    } catch (cause) {
      setError(communityError(cause));
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    void update(id, new FormData(event.currentTarget));
  }

  const shown = registrations?.filter((item) => filter === "all" || item.status === filter);
  const newCount = registrations?.filter((item) => item.status === "new").length ?? 0;
  return (
    <section className="intake-card intake-group registration-requests" aria-label="Registration requests">
      <div className="intake-heading">
        <Heading>Registration requests</Heading>
        {registrations && <span className="intake-status intake-status--pending">{newCount} new</span>}
      </div>
      <p className="intake-muted">Review requests from societies that registered on the public site.</p>
      <label>Show
        <select value={filter} onChange={(event) => setFilter(event.currentTarget.value as RegistrationStatus | "all")}>
          <option value="new">New</option>
          <option value="contacted">Contacted</option>
          <option value="onboarded">Onboarded</option>
          <option value="declined">Declined</option>
          <option value="all">All requests</option>
        </select>
      </label>
      {error && <div className="intake-error"><p role="alert">{error}</p><button type="button" onClick={() => void refresh()}>Retry</button></div>}
      {notice && <p role="status" className="intake-success">{notice}</p>}
      {!registrations && !error && <p role="status">Loading registration requests…</p>}
      {shown?.length === 0 && <p className="intake-muted">No registration requests in this view.</p>}
      <ul className="registration-list">
        {shown?.map((item) => (
          <li key={item.id} className="intake-card" aria-label={item.society_name}>
            <div className="intake-heading">
              <h4>{item.society_name}</h4>
              <span className={`intake-status intake-status--${statusTone[item.status]}`}>{statusLabel[item.status]}</span>
            </div>
            <dl className="registration-facts">
              <div><dt>Location</dt><dd>{item.city} · {item.pin_code}</dd></div>
              <div><dt>Flats</dt><dd>{item.source === "availability" ? `About ${item.total_flats}+` : item.total_flats}</dd></div>
              <div><dt>Contact</dt><dd>{item.contact_name}</dd></div>
              {item.mobile_number && <div><dt>Mobile</dt><dd><a href={`tel:+91${item.mobile_number}`}>+91 {item.mobile_number}</a></dd></div>}
              {item.email && <div><dt>Email</dt><dd><a href={`mailto:${item.email}`}>{item.email}</a></dd></div>}
              {item.delivery_days.length > 0 && <div><dt>Delivery days</dt><dd>{item.delivery_days.map((day) => dayLabel[day] ?? day).join(", ")}</dd></div>}
              <div><dt>Source</dt><dd>{item.source === "availability" ? "Availability checker" : "Register page"}</dd></div>
              <div><dt>Received</dt><dd>{received.format(new Date(item.created_at))}</dd></div>
            </dl>
            {item.note && <p className="intake-review"><strong>Latest note</strong> {item.note}</p>}
            {editing === item.id ? (
              <form onSubmit={(event) => save(event, item.id)}>
                <label>Status
                  <select name="status" defaultValue={item.status === "new" ? "contacted" : item.status} disabled={busy}>
                    <option value="contacted">Contacted</option>
                    <option value="onboarded">Onboarded</option>
                    <option value="declined">Declined</option>
                    <option value="new">New</option>
                  </select>
                </label>
                <label>Follow-up note<textarea name="note" required maxLength={500} rows={2} disabled={busy} /></label>
                <div className="intake-actions">
                  <button type="submit" disabled={busy}>Save follow-up</button>
                  <button type="button" className="intake-outline" disabled={busy} onClick={() => setEditing(undefined)}>Cancel</button>
                </div>
              </form>
            ) : (
              <div className="intake-actions">
                {(item.status === "new" || item.status === "contacted") && (
                  <button type="button" disabled={busy} onClick={() => void update(item.id)}>
                    Approve for pilot
                  </button>
                )}
                <button type="button" className="intake-outline" disabled={busy} onClick={() => setEditing(item.id)}>
                  Record follow-up<span className="sr-only"> for {item.society_name}</span>
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
