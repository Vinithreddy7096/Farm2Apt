import type { FormEvent } from "react";
import type { StaffCommunityDetails } from "./community";

const joined = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/** Location and towers shown on the public Join Your Community and availability pages. */
export default function HubDetailsPanel({ apartment, busy, onSave }: {
  apartment: StaffCommunityDetails;
  busy: boolean;
  onSave: (body: { locality: string; city: string; pin_code: string; towers: string[]; launch_listed: boolean }) => Promise<boolean>;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const towers = String(data.get("towers")).split("\n").map((tower) => tower.trim()).filter(Boolean);
    void onSave({
      locality: String(data.get("locality")).trim(),
      city: String(data.get("city")).trim(),
      pin_code: String(data.get("pin_code")).trim(),
      towers,
      launch_listed: data.get("launch_listed") === "on",
    });
  }
  return (
    <section className="intake-card community-section">
      <h3>Hub details</h3>
      <p className="intake-muted">Residents search by these details when they ask to join. Leave towers empty to let them type their block.</p>
      <form key={apartment.id} onSubmit={submit}>
        <div className="intake-field-pair">
          <label>Locality<input name="locality" defaultValue={apartment.locality} maxLength={120} disabled={busy} /></label>
          <label>City<input name="city" defaultValue={apartment.city} maxLength={60} disabled={busy} /></label>
        </div>
        <label>PIN code<input name="pin_code" defaultValue={apartment.pin_code} inputMode="numeric" maxLength={6} pattern="[1-9][0-9]{5}" disabled={busy} /></label>
        <label>Towers or blocks, one per line
          <textarea name="towers" rows={3} defaultValue={apartment.towers.join("\n")} disabled={busy} />
        </label>
        {!apartment.pilot_approved && (
          <label className="hub-launch">
            <input type="checkbox" name="launch_listed" defaultChecked={apartment.launch_listed} disabled={busy} />
            Show as launching soon on the public availability checker
          </label>
        )}
        <button type="submit" disabled={busy}>Save hub details</button>
      </form>
      {apartment.launch_waitlist.length > 0 && (
        <div className="hub-waitlist">
          <h4>Launch waitlist ({apartment.launch_waitlist.length})</h4>
          <p className="intake-muted">Tell these people when the apartment goes live.</p>
          <ul aria-label="Launch waitlist">
            {apartment.launch_waitlist.map((entry) => (
              <li key={entry.contact}>
                {entry.contact.includes("@")
                  ? <a href={`mailto:${entry.contact}`}>{entry.contact}</a>
                  : <a href={`tel:+91${entry.contact}`}>+91 {entry.contact}</a>}
                <span className="intake-muted"> · {joined.format(new Date(entry.created_at))}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
