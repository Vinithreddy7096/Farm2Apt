import { useCallback, useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { communityError } from "./community";

type JoinStatus = "pending" | "approved" | "declined";

interface StaffJoinRequest {
  id: number;
  apartment_id: number;
  apartment_name: string;
  tower: string;
  floor: string;
  flat_number: string;
  residency: "" | "owner" | "tenant";
  resident_name: string;
  mobile_number: string;
  username: string;
  status: JoinStatus;
  note: string;
  created_at: string;
}

const path = "staff/join-requests/";
const label: Record<JoinStatus, string> = { pending: "Pending", approved: "Approved", declined: "Declined" };
const tone: Record<JoinStatus, string> = { pending: "pending", approved: "approved", declined: "declined" };
const received = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** Residents asking to join an apartment from the public Join Your Community page. */
export default function JoinRequestsPanel({ heading: Heading, onDecided }: { heading: "h2" | "h3"; onDecided: (apartmentId: number) => void }) {
  const [status, setStatus] = useState<JoinStatus | "all">("pending");
  const [requests, setRequests] = useState<StaffJoinRequest[]>();
  const [deciding, setDeciding] = useState<{ id: number; decision: "approve" | "decline" }>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setError("");
    try {
      setRequests((await intakeRequest<{ requests: StaffJoinRequest[] }>(`${path}?status=${status}`)).requests);
    } catch (cause) {
      setError(communityError(cause));
    }
  }, [status]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function decide(event: FormEvent<HTMLFormElement>, request: StaffJoinRequest, decision: "approve" | "decline") {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note")).trim();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await intakeRequest<StaffJoinRequest>(`${path}${request.id}/decision/`, { method: "POST", body: { decision, note } });
      setRequests((current) => current?.map((item) => item.id === updated.id ? updated : item));
      setDeciding(undefined);
      setNotice(decision === "approve" ? `${updated.resident_name} can now order for ${updated.apartment_name}.` : "Request declined.");
      if (decision === "approve") onDecided(updated.apartment_id);
    } catch (cause) {
      setError(communityError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="intake-card intake-group registration-requests" aria-label="Join requests">
      <div className="intake-heading">
        <Heading>Join requests</Heading>
        {status === "pending" && requests && <span className="intake-status intake-status--pending">{requests.length} pending</span>}
      </div>
      <p className="intake-muted">Residents asking to join an apartment. Approving adds them as an active member.</p>
      <label>Show
        <select value={status} onChange={(event) => setStatus(event.currentTarget.value as JoinStatus | "all")}>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="declined">Declined</option>
          <option value="all">All requests</option>
        </select>
      </label>
      {error && <div className="intake-error"><p role="alert">{error}</p><button type="button" onClick={() => void refresh()}>Retry</button></div>}
      {notice && <p role="status" className="intake-success">{notice}</p>}
      {!requests && !error && <p role="status">Loading join requests…</p>}
      {requests?.length === 0 && <p className="intake-muted">No join requests in this view.</p>}
      <ul className="registration-list">
        {requests?.map((request) => (
          <li key={request.id} className="intake-card" aria-label={`${request.resident_name} for ${request.apartment_name}`}>
            <div className="intake-heading">
              <h4>{request.resident_name} · {request.apartment_name}</h4>
              <span className={`intake-status intake-status--${tone[request.status]}`}>{label[request.status]}</span>
            </div>
            <dl className="registration-facts">
              <div><dt>Flat</dt><dd>{request.tower}{request.floor && `, floor ${request.floor}`}, {request.flat_number}</dd></div>
              {request.residency && <div><dt>Residency</dt><dd>{request.residency === "owner" ? "Owner" : "Tenant"}</dd></div>}
              <div><dt>Account</dt><dd>{request.username}</dd></div>
              <div><dt>Mobile</dt><dd><a href={`tel:+91${request.mobile_number}`}>+91 {request.mobile_number}</a></dd></div>
              <div><dt>Received</dt><dd>{received.format(new Date(request.created_at))}</dd></div>
            </dl>
            {request.note && <p className="intake-review"><strong>Decision note</strong> {request.note}</p>}
            {request.status === "pending" && (deciding?.id === request.id ? (
              <form onSubmit={(event) => void decide(event, request, deciding.decision)}>
                <label>{deciding.decision === "approve" ? "Approval note" : "Reason for declining"}
                  <textarea name="note" required maxLength={500} rows={2} disabled={busy} />
                </label>
                <div className="intake-actions">
                  <button type="submit" className={deciding.decision === "decline" ? "intake-danger" : undefined} disabled={busy}>
                    {deciding.decision === "approve" ? "Confirm approval" : "Confirm decline"}
                  </button>
                  <button type="button" className="intake-outline" disabled={busy} onClick={() => setDeciding(undefined)}>Cancel</button>
                </div>
              </form>
            ) : (
              <div className="intake-actions">
                <button type="button" disabled={busy} onClick={() => setDeciding({ id: request.id, decision: "approve" })}>
                  Approve<span className="sr-only"> {request.resident_name}</span>
                </button>
                <button type="button" className="intake-danger" disabled={busy} onClick={() => setDeciding({ id: request.id, decision: "decline" })}>
                  Decline<span className="sr-only"> {request.resident_name}</span>
                </button>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
