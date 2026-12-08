import type { FormEvent } from "react";
import type { StaffCommunityDetails } from "./community";

/** Location and towers shown to residents on the public Join Your Community page. */
export default function HubDetailsPanel({ apartment, busy, onSave }: {
  apartment: StaffCommunityDetails;
  busy: boolean;
  onSave: (body: { locality: string; city: string; pin_code: string; towers: string[] }) => Promise<boolean>;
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
        <button type="submit" disabled={busy}>Save hub details</button>
      </form>
    </section>
  );
}
