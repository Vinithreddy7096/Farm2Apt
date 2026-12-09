import { useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, writeStaff } from "../api/procurement";
import { ticketCategoryLabel, ticketStatusLabel, type SupportTicket, type TicketStatus } from "../checkout/residentApi";
import { EmptyState } from "../intake/presentation";

interface StaffTicket extends SupportTicket {
  resident: string;
}

const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const path = "staff/support-tickets/";

/** Resident help requests: procurement replies, marks them in review, or resolves them. */
export default function ResidentTickets() {
  const [tickets, setTickets] = useState<StaffTicket[]>();
  const [filter, setFilter] = useState<TicketStatus | "">("open");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number>();

  useEffect(() => {
    let active = true;
    setTickets(undefined);
    setError("");
    void intakeRequest<{ tickets: StaffTicket[] }>(path + (filter ? "?status=" + filter : "")).then(
      ({ tickets }) => { if (active) setTickets(tickets); },
      (cause: unknown) => { if (active) setError(staffError(cause)); },
    );
    return () => { active = false; };
  }, [filter]);

  async function respond(event: FormEvent<HTMLFormElement>, ticket: StaffTicket) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(ticket.id);
    setError("");
    try {
      const updated = await writeStaff<StaffTicket>(path + ticket.id + "/respond/", {
        status: form.get("status"), response: String(form.get("response")).trim(),
      });
      setTickets((current) => current?.map((entry) => entry.id === updated.id ? updated : entry)
        .filter((entry) => !filter || entry.status === filter));
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section className="intake-card intake-group" aria-labelledby="resident-tickets-title">
      <div className="panel-head panel-head--split">
        <h2 id="resident-tickets-title">Resident support requests</h2>
        {tickets && <span className="count-pill">{tickets.length} shown</span>}
      </div>
      <div className="chips" role="group" aria-label="Request status">
        {([["open", "Open"], ["in_review", "In review"], ["resolved", "Resolved"], ["", "All"]] as const).map(([value, label]) => (
          <button key={label} type="button" className="chip" aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
        ))}
      </div>
      {error && <p className="intake-error" role="alert">{error}</p>}
      {!tickets && !error && <p role="status">Loading support requests…</p>}
      {tickets?.length === 0 && <EmptyState title="No requests in this view.">Residents raise requests from Help &amp; support in their shop.</EmptyState>}
      {tickets?.map((ticket) => (
        <article className="intake-card" key={ticket.id} aria-label={"Support request " + ticket.id}>
          <div className="intake-heading">
            <h3>#{ticket.id} · {ticket.subject}</h3>
            <span className={"intake-status intake-status--" + (ticket.status === "resolved" ? "approved" : ticket.status === "in_review" ? "pending" : "awaiting")}>
              {ticketStatusLabel[ticket.status]}
            </span>
          </div>
          <p className="intake-muted">{ticket.resident} · {ticketCategoryLabel[ticket.category]}{ticket.order_id && ` · Order #${ticket.order_id}`} · {date.format(new Date(ticket.created_at))} IST</p>
          <p>{ticket.description}</p>
          {ticket.response && <p className="intake-review"><strong>Reply</strong> {ticket.response}</p>}
          {ticket.status !== "resolved" && (
            <form onSubmit={(event) => void respond(event, ticket)}>
              <label>Reply to resident<textarea name="response" rows={2} maxLength={1000} required disabled={busy !== undefined} /></label>
              <div className="intake-field-pair">
                <label>Status
                  <select name="status" defaultValue="resolved" disabled={busy !== undefined}>
                    <option value="in_review">In review</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </label>
                <div className="form-actions"><button type="submit" disabled={busy !== undefined}>{busy === ticket.id ? "Sending…" : "Send reply"}</button></div>
              </div>
            </form>
          )}
        </article>
      ))}
    </section>
  );
}
