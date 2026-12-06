import { type FormEvent, useRef } from "react";

import type { Enrollment } from "./community";

export default function EnrollmentPanel({ coordinator, records, busy, onSave }: {
  coordinator?: boolean;
  records: Enrollment[];
  busy: boolean;
  onSave: (username: string, active: boolean) => Promise<boolean>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const label = coordinator ? "Coordinator" : "Resident";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const username = input.current?.value.trim();
    if (username && await onSave(username, true) && input.current) input.current.value = "";
  }

  return (
    <section className="intake-card community-section">
      <h3>{coordinator ? "Coordinator assignments" : "Resident memberships"}</h3>
      {records.length > 0 && (
        <ul className="community-records">
          {records.map((record) => (
            <li key={record.username} className="community-record">
              <div className="intake-heading">
                <strong>{record.username}</strong>
                <span className={record.active ? "intake-status intake-status--approved" : "intake-status"}>
                  {record.active ? "Active" : "Inactive"}
                </span>
              </div>
              <button type="button" className="intake-outline" disabled={busy}
                onClick={() => void onSave(record.username, !record.active)}>
                {record.active ? "Deactivate" : "Reactivate"} {record.username}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="community-inline-form" onSubmit={submit}>
        <label>{label} username<input ref={input} name="username" required maxLength={150} disabled={busy} /></label>
        <button type="submit" disabled={busy}>{coordinator ? "Assign coordinator" : "Add resident"}</button>
      </form>
    </section>
  );
}
