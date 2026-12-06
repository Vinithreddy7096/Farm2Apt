import { type FormEvent, useRef, useState } from "react";

import { formatFee, formatWindow, type StaffWindow, windowLocalValue } from "./community";

export default function WindowsPanel({ windows, busy, onSave }: {
  windows: StaffWindow[];
  busy: boolean;
  onSave: (id: number | undefined, body: object) => Promise<boolean>;
}) {
  const [editingId, setEditingId] = useState<number>();
  const form = useRef<HTMLFormElement>(null);
  const editing = windows.find((window) => window.id === editingId);
  const startsAt = windowLocalValue(editing?.starts_at);
  const endsAt = windowLocalValue(editing?.ends_at);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const start = String(data.get("starts_at"));
    const end = String(data.get("ends_at"));
    const fee = Math.round(Number(data.get("fee")) * 100);
    const body = {
      ...(!editing || start !== startsAt ? { starts_at: start + "+05:30" } : {}),
      ...(!editing || end !== endsAt ? { ends_at: end + "+05:30" } : {}),
      delivery_fee_paise: fee,
    };
    if (await onSave(editing?.id, body)) {
      setEditingId(undefined);
      form.current?.reset();
    }
  }

  return (
    <section className="intake-card community-section">
      <h3>Delivery windows</h3>
      {windows.length === 0 && <p className="intake-muted">No delivery windows scheduled.</p>}
      <ul className="community-records">
        {windows.map((window) => {
          const closed = new Date(window.starts_at).getTime() <= Date.now();
          return (
            <li key={window.id} className="community-record">
              <div className="intake-group">
                <strong>{formatWindow(window)}</strong>
                <p>{formatFee(window.delivery_fee_paise)} <span className={
                  !closed && window.active ? "intake-status intake-status--approved" : "intake-status"}>
                  {closed ? "Booking closed" : window.active ? "Active" : "Inactive"}
                </span></p>
              </div>
              {!closed && (
                <div className="intake-actions">
                  <button type="button" className="intake-outline" disabled={busy}
                    aria-label={`Edit window ${formatWindow(window)}`}
                    aria-pressed={editingId === window.id}
                    onClick={() => setEditingId(window.id)}>Edit</button>
                  <button type="button" className="intake-outline" disabled={busy}
                    onClick={() => void onSave(window.id, { active: !window.active })}>
                    {window.active ? "Set inactive" : "Set active"}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <form ref={form} key={editing?.id ?? "new"} onSubmit={submit}>
        {editing && <p>Editing {formatWindow(editing)}</p>}
        <div className="community-time-fields">
          <label>Start (India time)
            <input name="starts_at" type="datetime-local" required defaultValue={startsAt} disabled={busy} />
          </label>
          <label>End (India time)
            <input name="ends_at" type="datetime-local" required defaultValue={endsAt} disabled={busy} />
          </label>
          <label>Delivery fee (INR)
            <input name="fee" type="number" min="0" step="0.01" max="21474836.47" required
              defaultValue={editing ? (editing.delivery_fee_paise / 100).toFixed(2) : "0"} disabled={busy} />
          </label>
        </div>
        <div className="intake-actions">
          <button type="submit" disabled={busy}>{editing ? "Save window" : "Add window"}</button>
          {editing && <button type="button" className="intake-outline" disabled={busy}
            onClick={() => setEditingId(undefined)}>Cancel edit</button>}
        </div>
      </form>
    </section>
  );
}
